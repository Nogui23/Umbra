package io.github.nogui23.umbra

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import okhttp3.Call
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Downloads of movies and episodes. Port of src/Umbra.Core/Downloads.cs: a queue with 1–3 transfers at a time, pause,
 * resume from where the file was left (HTTP Range), retries after connection drops, optional reconnection when the
 * server slows the transfer down, and pictures saved with the item so the library shows them without connection.
 *
 * Item (as JSON, also what the page gets): { id, accountId, key, isEpisode, title, subtitle, image, group, season,
 * episode, filePath, added, info, state, total, received, error, speed }. The address of the file is kept encrypted.
 */
object Downloads {
    const val QUEUED = "queued"
    const val DOWNLOADING = "downloading"
    const val PAUSED = "paused"
    const val COMPLETED = "completed"
    const val FAILED = "failed"

    private const val MAX_ATTEMPTS = 5
    private const val STALL_TIMEOUT_MS = 45_000L
    private const val THROTTLE_MIN_BURST = 1_500_000.0
    private const val THROTTLE_RATIO = 0.35
    private const val THROTTLE_SLOW_FOR_MS = 20_000L
    private const val THROTTLE_MIN_AGE_MS = 30_000L
    private const val THROTTLE_MIN_LEFT = 50L shl 20
    private const val THROTTLE_MIN_GAIN = 30L shl 20

    private val VIDEO_EXTENSIONS = setOf("mp4", "m4v", "mkv", "avi", "mov", "ts", "m2ts", "mts", "webm", "wmv", "flv",
        "mpg", "mpeg", "3gp", "ogv", "vob", "divx", "rmvb", "asf")
    private val STREAM_EXTENSIONS = setOf("m3u8", "m3u", "mpd", "ism", "isml")

    class Item(val json: JSONObject) {
        val id: String get() = json.getString("id")
        var state: String
            get() = json.optString("state", QUEUED)
            set(v) { json.put("state", v) }
        val filePath: String get() = json.getString("filePath")
        var url = ""
        @Volatile var speed = 0.0
    }

    private lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private val items = ArrayList<Item>()
    private val running = ConcurrentHashMap<String, Run>()
    private val pool = Executors.newCachedThreadPool()
    private var started = false
    private var maxParallel = 1
    @Volatile var reconnectWhenThrottled = false
    @Volatile var notifyWhenDone = true
    var folderIndex = 0
    private var suspended = false
    private var notifyPending = false
    private var lastNotify = 0L

    private val storeFile get() = File(app.filesDir, "downloads.json")

    /** Loads the saved list and continues what was left unfinished. Main thread. */
    fun start(context: Context) {
        if (started) return
        app = context.applicationContext
        try {
            if (storeFile.exists()) {
                val arr = JSONArray(storeFile.readText())
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val item = Item(o)
                    item.url = Secret.unprotect(o.optString("urlEnc"))
                    if (item.url.isEmpty() && !o.optBoolean("imported")) continue
                    if (item.state == COMPLETED) {
                        if (!File(item.filePath).exists()) continue
                    } else {
                        if (item.state == DOWNLOADING) item.state = QUEUED
                        o.put("received", partLength(item))
                    }
                    items.add(item)
                }
            }
        } catch (e: Exception) {
            AppLog.write("downloads", "No se pudo leer la lista: $e")
        }
        started = true
        pump()
        items.forEach { cacheArt(it) }
    }

    fun configure(o: JSONObject) = main.post {
        maxParallel = o.optInt("parallel", maxParallel).coerceIn(1, 3)
        reconnectWhenThrottled = o.optBoolean("reconnect", reconnectWhenThrottled)
        notifyWhenDone = o.optBoolean("notify", notifyWhenDone)
        folderIndex = o.optInt("folder", folderIndex)
        pump()
    }

    /** While true nothing is transferred (a stream is playing on an account without a spare connection). */
    fun setSuspended(value: Boolean) = main.post {
        if (suspended == value) return@post
        suspended = value
        if (value) {
            items.filter { it.state == DOWNLOADING }.forEach { cancel(it); it.state = QUEUED }
            changed()
        } else pump()
    }

    // ----- Queries -----

    fun list(): String = JSONArray().apply {
        synchronized(items) { items.forEach { put(view(it)) } }
    }.toString()

    private fun view(item: Item): JSONObject {
        val o = JSONObject(item.json.toString())
        o.remove("urlEnc")
        o.put("speed", item.speed)
        return o
    }

    fun canDownload(url: String): Boolean {
        val u = try { android.net.Uri.parse(url) } catch (_: Exception) { return false }
        if (u.scheme != "http" && u.scheme != "https") return false
        val ext = (u.lastPathSegment ?: "").substringAfterLast('.', "").lowercase()
        return ext !in STREAM_EXTENSIONS
    }

    // ----- Commands (main thread) -----

    /** request: { accountId, key, url, title, subtitle, image, group?, season?, episode?, fileName, ext, isEpisode, info? } */
    fun enqueue(request: JSONObject): String {
        val accountId = request.optString("accountId")
        val key = request.optString("key")
        items.firstOrNull { it.json.optString("accountId") == accountId && it.json.optString("key") == key }?.let { return it.id }
        val url = request.getString("url")
        val o = JSONObject()
            .put("id", UUID.randomUUID().toString().replace("-", ""))
            .put("accountId", accountId)
            .put("key", key)
            .put("isEpisode", request.optBoolean("isEpisode"))
            .put("title", request.optString("title"))
            .put("subtitle", request.optString("subtitle"))
            .put("image", request.optString("image"))
            .put("group", request.optString("group"))
            .put("season", request.optInt("season"))
            .put("episode", request.optInt("episode"))
            .put("urlEnc", Secret.protect(url))
            .put("added", System.currentTimeMillis())
            .put("state", QUEUED)
            .put("total", 0L)
            .put("received", 0L)
            .put("error", "")
        request.optJSONObject("info")?.let { o.put("info", it) }
        o.put("filePath", newPath(request.optString("group"), request.optString("fileName"), url, request.optString("ext")))
        val item = Item(o)
        item.url = url
        synchronized(items) { items.add(item) }
        save()
        changed()
        pump()
        cacheArt(item)
        return item.id
    }

    fun setInfo(id: String, info: JSONObject) {
        val item = find(id) ?: return
        item.json.put("info", info)
        save()
        cacheArt(item)
    }

    fun pause(id: String) {
        val item = find(id) ?: return
        if (item.state != QUEUED && item.state != DOWNLOADING) return
        cancel(item)
        item.state = PAUSED
        save(); changed(); pump()
    }

    fun resume(id: String) {
        val item = find(id) ?: return
        if (item.state != PAUSED && item.state != FAILED) return
        item.json.put("error", "")
        item.state = QUEUED
        save(); changed(); pump()
    }

    /** Takes the item off the list and deletes its file (finished or partial) and its pictures. */
    fun remove(id: String) {
        val item = find(id) ?: return
        cancel(item)
        synchronized(items) { items.remove(item) }
        save(); changed(); pump()
        pool.execute {
            val files = mutableListOf(File(item.filePath), File(item.filePath + ".part"))
            Storage.art(app).listFiles { f -> f.name.startsWith(item.id + "-") }?.let { files.addAll(it) }
            repeat(10) {
                if (files.all { !it.exists() || it.delete() }) return@execute
                Thread.sleep(400)
            }
        }
    }

    /** Adds a finished item whose file is already in place (an imported library). */
    fun addImported(o: JSONObject) {
        o.put("imported", true)
        synchronized(items) { items.add(Item(o)) }
        save(); changed()
    }

    fun find(id: String): Item? = synchronized(items) { items.firstOrNull { it.id == id } }

    fun allItems(): List<Item> = synchronized(items) { items.toList() }

    // ----- Queue -----

    private fun pump() {
        if (!started || suspended) { updateService(); return }
        while (running.size < maxParallel) {
            val next = synchronized(items) { items.firstOrNull { it.state == QUEUED && !running.containsKey(it.id) } } ?: break
            val run = Run(next)
            running[next.id] = run
            next.state = DOWNLOADING
            pool.execute { run.loop() }
        }
        updateService()
        changed()
    }

    private fun cancel(item: Item) {
        running.remove(item.id)?.cancel()
        item.speed = 0.0
    }

    private fun finish(run: Run, state: String, error: String) = main.post {
        val item = run.item
        if (running[item.id] !== run) return@post   // paused, removed or restarted meanwhile
        running.remove(item.id)
        item.speed = 0.0
        item.json.put("error", error)
        if (state == COMPLETED) {
            val size = File(item.filePath).length()
            item.json.put("total", size).put("received", size)
        }
        item.state = state
        save()
        if (state == COMPLETED || state == FAILED) Notify.finished(app, item, state == COMPLETED)
        MainActivity.instance?.emit("downloadFinished", view(item))
        pump()
    }

    @Synchronized
    private fun save() {
        try {
            val arr = JSONArray()
            synchronized(items) { items.forEach { arr.put(it.json) } }
            val tmp = File(storeFile.path + ".tmp")
            tmp.writeText(arr.toString())
            tmp.renameTo(storeFile)
        } catch (e: Exception) {
            AppLog.write("downloads", "No se pudo guardar la lista: $e")
        }
    }

    /** Tells the page (at most twice a second) and refreshes the notification. */
    private fun changed() {
        if (notifyPending) return
        notifyPending = true
        val wait = (500 - (System.currentTimeMillis() - lastNotify)).coerceAtLeast(0)
        main.postDelayed({
            notifyPending = false
            lastNotify = System.currentTimeMillis()
            MainActivity.instance?.emit("downloads", JSONArray(list()))
            DownloadService.refresh(app)
        }, wait)
    }

    private fun updateService() {
        val active = running.isNotEmpty()
        if (active) DownloadService.start(app) else DownloadService.stop(app)
    }

    fun summary(): Pair<Int, Double> {
        val active = synchronized(items) { items.filter { it.state == DOWNLOADING } }
        var total = 0L; var have = 0L
        active.forEach { total += it.json.optLong("total"); have += it.json.optLong("received") }
        return active.size to (if (total > 0) have.toDouble() / total else 0.0)
    }

    private fun partLength(item: Item): Long = File(item.filePath + ".part").let { if (it.exists()) it.length() else 0 }

    // ----- Transfer -----

    private class Permanent(message: String) : Exception(message)
    private class Throttled : Exception()

    private class Run(val item: Item) {
        @Volatile var cancelled = false
        @Volatile var call: Call? = null
        var mayReconnect = true
        var afterThrottle = false
        var reconnects = 0

        fun cancel() {
            cancelled = true
            try { call?.cancel() } catch (_: Exception) { }
        }

        fun loop() {
            val power = app.getSystemService(Context.POWER_SERVICE) as PowerManager
            val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "umbra:download").apply { setReferenceCounted(false) }
            lock.acquire(6 * 60 * 60 * 1000L)
            try {
                var attempts = 0
                while (!cancelled) {
                    val before = partLength(item)
                    try {
                        transfer()
                        if (reconnects > 0) AppLog.write("downloads", "«${item.json.optString("title")}»: terminada con $reconnects reconexiones.")
                        finish(this, COMPLETED, "")
                        return
                    } catch (e: Throttled) {
                        afterThrottle = true
                        reconnects++
                        attempts = 0
                        Thread.sleep(1500)
                    } catch (e: Permanent) {
                        if (cancelled) return
                        AppLog.write("downloads", "Fallida (${item.json.optString("title")}): ${e.message}")
                        finish(this, FAILED, e.message ?: "")
                        return
                    } catch (e: Exception) {
                        if (cancelled) return
                        if (partLength(item) > before) attempts = 0
                        if (++attempts >= MAX_ATTEMPTS) {
                            AppLog.write("downloads", "Fallida (${item.json.optString("title")}): $e")
                            finish(this, FAILED, friendly(e))
                            return
                        }
                        Thread.sleep(3000L * attempts)
                    }
                }
            } catch (_: InterruptedException) {
            } finally {
                if (lock.isHeld) lock.release()
            }
        }

        private fun friendly(e: Exception): String = when (e) {
            is java.net.SocketTimeoutException -> Text.t("El servidor dejó de enviar datos.")
            is java.net.UnknownHostException -> Text.t("No se pudo conectar con el servidor. Comprueba tu conexión a Internet.")
            else -> e.message?.takeIf { it.isNotBlank() } ?: Text.t("Se ha cortado la conexión.")
        }

        private fun transfer() {
            val throttledBefore = afterThrottle
            afterThrottle = false
            val target = File(item.filePath)
            val part = File(item.filePath + ".part")
            target.parentFile?.mkdirs()
            var have = partLength(item)

            val request = Request.Builder().url(item.url).header("User-Agent", Settings.userAgent)
            if (have > 0) request.header("Range", "bytes=$have-")
            val c = Http.client(app).newBuilder()
                .readTimeout(STALL_TIMEOUT_MS, java.util.concurrent.TimeUnit.MILLISECONDS)
                .build().newCall(request.build())
            call = c
            if (cancelled) return
            c.execute().use { response ->
                val code = response.code
                if (code == 416) {
                    val totalHeader = response.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                    if (have > 0 && totalHeader == have) { part.renameTo(target); return }
                    part.delete()
                    throw IOException("El archivo parcial no coincide con el del servidor.")
                }
                if (throttledBefore && (code == 401 || code == 403)) {
                    mayReconnect = false
                    throw IOException("El servidor rechazó la reconexión.")
                }
                if (code == 401 || code == 403) throw Permanent(Text.t("El servidor ha rechazado la descarga. Puede que la cuenta no tenga conexiones libres o que el proveedor no permita descargar."))
                if (code !in 200..299) {
                    val text = Text.t("El servidor respondió con un error {0} ({1}).", code, response.message.ifBlank { "HTTP" })
                    if (code >= 500 || code == 429) throw IOException(text)
                    throw Permanent(text)
                }
                val type = response.body?.contentType()?.let { "${it.type}/${it.subtype}" } ?: ""
                if (type.startsWith("text/") || type.contains("mpegurl") || type.contains("json"))
                    throw Permanent(Text.t("El servidor no ha devuelto un archivo de vídeo."))

                val append = have > 0 && code == 206
                if (!append) have = 0
                val resumable = append || response.header("Accept-Ranges")?.contains("bytes", true) == true
                if (throttledBefore && !append) mayReconnect = false
                val length = response.body?.contentLength() ?: -1
                val total = if (append) {
                    response.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull() ?: (if (length >= 0) have + length else 0)
                } else if (length >= 0) length else 0
                val free = Storage.freeSpace(target.parentFile ?: target)
                if (total > 0 && free in 0 until (total - have))
                    throw Permanent(Text.t("No hay espacio suficiente ({0} libres).", Text.size(free)))

                val startedAt = have
                main.post { item.json.put("received", startedAt).put("total", total); changed() }
                val started = System.currentTimeMillis()
                var burst = 0.0
                var slowSince = 0L
                val source = response.body!!.byteStream()
                FileOutputStream(part, append).use { out ->
                    val buffer = ByteArray(1 shl 17)
                    var clock = System.currentTimeMillis()
                    var window = 0L
                    var speed = 0.0
                    while (true) {
                        if (cancelled) return
                        val read = source.read(buffer)
                        if (read < 0) break
                        try {
                            out.write(buffer, 0, read)
                        } catch (e: IOException) {
                            if (e.message?.contains("ENOSPC") == true) throw Permanent(Text.t("El almacenamiento se ha llenado."))
                            throw e
                        }
                        have += read
                        window += read
                        val now = System.currentTimeMillis()
                        if (now - clock < 500) continue
                        val current = window * 1000.0 / (now - clock)
                        speed = if (speed <= 0) current else speed * 0.7 + current * 0.3
                        val received = have
                        item.speed = speed
                        main.post { if (item.state == DOWNLOADING) { item.json.put("received", received).put("total", total); changed() } }
                        clock = now
                        window = 0

                        if (!reconnectWhenThrottled || !mayReconnect || !resumable || total <= 0) continue
                        burst = maxOf(burst, speed)
                        if (burst < THROTTLE_MIN_BURST || speed >= burst * THROTTLE_RATIO) { slowSince = 0; continue }
                        if (slowSince == 0L) slowSince = now
                        if (now - slowSince < THROTTLE_SLOW_FOR_MS || now - started < THROTTLE_MIN_AGE_MS || total - have < THROTTLE_MIN_LEFT) continue
                        if (have - startedAt < THROTTLE_MIN_GAIN) { mayReconnect = false; continue }
                        AppLog.write("downloads", "«${item.json.optString("title")}»: el servidor ha frenado la descarga; reconectando.")
                        throw Throttled()
                    }
                }
                if (cancelled) return
                if (total > 0 && have < total) throw IOException(Text.t("La conexión se cortó antes de terminar."))
                if (target.exists()) target.delete()
                if (!part.renameTo(target)) throw IOException("No se pudo terminar el archivo.")
            }
        }
    }

    // ----- Pictures -----

    private fun cacheArt(item: Item) {
        val info = item.json.optJSONObject("info")
        val urls = listOfNotNull(item.json.optString("image"), info?.optString("poster"), info?.optString("backdrop"))
            .filter { it.startsWith("http://") || it.startsWith("https://") }.distinct()
        if (urls.isEmpty()) return
        pool.execute {
            for (url in urls) {
                try {
                    val ext = url.substringBefore('?').substringAfterLast('.', "jpg").lowercase().let {
                        if (it in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp")) it else "jpg"
                    }
                    val name = "${item.id}-${Integer.toHexString(url.hashCode())}.$ext"
                    val file = File(Storage.art(app), name)
                    val req = Request.Builder().url(url).header("User-Agent", Settings.userAgent).build()
                    Http.client(app).newCall(req).execute().use { r ->
                        if (!r.isSuccessful) return@use
                        val bytes = r.body?.byteStream()?.use { s -> s.readNBytesCompat(12 shl 20) } ?: return@use
                        if (bytes.isEmpty() || !looksLikeImage(bytes)) return@use
                        file.writeBytes(bytes)
                        main.post {
                            if (find(item.id) == null) { file.delete(); return@post }
                            val local = "/local/art/$name"
                            if (item.json.optString("image") == url) item.json.put("image", local)
                            item.json.optJSONObject("info")?.let { i ->
                                if (i.optString("poster") == url) i.put("poster", local)
                                if (i.optString("backdrop") == url) i.put("backdrop", local)
                            }
                            save(); changed()
                        }
                    }
                } catch (e: Exception) {
                    AppLog.write("downloads", "No se pudo guardar una imagen de «${item.json.optString("title")}»: $e")
                }
            }
        }
    }

    fun looksLikeImage(b: ByteArray): Boolean {
        if (b.size <= 12) return false
        fun at(i: Int, vararg v: Int) = v.indices.all { b[i + it].toInt() and 0xff == v[it] }
        return at(0, 0xFF, 0xD8, 0xFF) || at(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) ||
            at(0, 'G'.code, 'I'.code, 'F'.code, '8'.code) || at(0, 'B'.code, 'M'.code) ||
            (at(0, 'R'.code, 'I'.code, 'F'.code, 'F'.code) && at(8, 'W'.code, 'E'.code, 'B'.code, 'P'.code))
    }

    // ----- File names -----

    fun isVideoExtension(ext: String?) = (ext ?: "").trim().trimStart('.').lowercase() in VIDEO_EXTENSIONS

    private fun folder(): File {
        val roots = Storage.downloadRoots(app)
        return File(roots[folderIndex.coerceIn(0, roots.size - 1)], "Umbra")
    }

    fun newFilePath(group: String?, fileName: String, ext: String) = newPath(group, fileName, "", ext)

    private fun newPath(group: String?, fileName: String, url: String, ext: String): String {
        val dir = if (group.isNullOrBlank()) folder() else File(folder(), safeName(group))
        val name = safeName(fileName)
        val fromUrl = url.substringBefore('?').substringAfterLast('/').substringAfterLast('.', "")
        val e = when {
            isVideoExtension(fromUrl) -> fromUrl.lowercase()
            isVideoExtension(ext) -> ext.trim().trimStart('.').lowercase()
            else -> "mp4"
        }
        var file = File(dir, "$name.$e")
        var n = 2
        while (file.exists() || File(file.path + ".part").exists() || synchronized(items) { items.any { it.filePath == file.path } }) {
            file = File(dir, "$name ($n).$e"); n++
        }
        return file.path
    }

    fun safeName(text: String?): String {
        val bad = "\\/:*?\"<>|"
        val cleaned = (text ?: "").map { if (it in bad || it.isISOControl()) ' ' else it }.joinToString("")
        var name = cleaned.split(' ').filter { it.isNotEmpty() }.joinToString(" ").trim('.', ' ')
        if (name.length > 120) name = name.substring(0, 120).trim('.', ' ')
        return name.ifEmpty { "video" }
    }
}

private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buf = ByteArray(1 shl 16)
    while (out.size() <= limit) {
        val n = read(buf)
        if (n < 0) break
        out.write(buf, 0, n)
    }
    return if (out.size() > limit) ByteArray(0) else out.toByteArray()
}

/** Settings the native side needs from the page. */
object Settings {
    @Volatile var userAgent = "VLC/3.0.21 LibVLC/3.0.21"
    @Volatile var language = "es"
}

/** The few texts the native side shows (notifications, download errors), in the language of the interface. */
object Text {
    private val en = mapOf(
        "El servidor dejó de enviar datos." to "The server stopped sending data.",
        "No se pudo conectar con el servidor. Comprueba tu conexión a Internet." to "Could not connect to the server. Check your Internet connection.",
        "Se ha cortado la conexión." to "The connection was lost.",
        "El servidor ha rechazado la descarga. Puede que la cuenta no tenga conexiones libres o que el proveedor no permita descargar." to
            "The server refused the download. The account may have no free connections, or the provider may not allow downloads.",
        "El servidor respondió con un error {0} ({1})." to "The server answered with error {0} ({1}).",
        "El servidor no ha devuelto un archivo de vídeo." to "The server did not return a video file.",
        "No hay espacio suficiente ({0} libres)." to "Not enough space ({0} free).",
        "El almacenamiento se ha llenado." to "The storage is full.",
        "La conexión se cortó antes de terminar." to "The connection dropped before the end.",
        "Descargas" to "Downloads",
        "Descargando {0}" to "Downloading {0}",
        "{0} descargas en curso" to "{0} downloads in progress",
        "Descarga terminada" to "Download finished",
        "Descarga fallida" to "Download failed",
        "Descargando Umbra {0}…" to "Downloading Umbra {0}…",
        "Este archivo no es una biblioteca exportada desde Umbra." to "This file is not a library exported from Umbra.",
        "Este archivo se exportó con una versión más nueva de Umbra." to "This file was exported with a newer version of Umbra.",
        "No hay nada que exportar." to "There is nothing to export.",
        "No se encuentra la carpeta." to "The folder cannot be found.",
        "No se pudo abrir la carpeta. Revisa la dirección, el usuario y la contraseña." to "The folder could not be opened. Check the address, the username and the password.",
        "Umbra no tiene permiso para leer esta carpeta." to "Umbra is not allowed to read this folder.",
        "La actualización se ha descargado mal. Inténtalo otra vez." to "The update did not download correctly. Try again.",
        "Android no dejó instalar la actualización: {0}" to "Android did not let the update be installed: {0}",
        "Umbra se ha actualizado" to "Umbra has been updated",
        "Actualizaciones" to "Updates",
        "Pulsa para abrir la versión {0}." to "Tap to open version {0}.",
    )

    fun t(text: String, vararg args: Any?): String {
        var s = if (Settings.language == "en") en[text] ?: text else text
        args.forEachIndexed { i, a -> s = s.replace("{$i}", a.toString()) }
        return s
    }

    fun size(bytes: Long): String {
        if (bytes < 0) return "?"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        var v = bytes.toDouble(); var u = 0
        while (v >= 1024 && u < units.size - 1) { v /= 1024; u++ }
        return if (u == 0) "$bytes B" else String.format(java.util.Locale.ROOT, "%.1f %s", v, units[u])
    }
}

/** Notifications: the progress of downloads (needed to keep them going with the app in the background) and their end. */
object Notify {
    const val CHANNEL = "downloads"
    const val PROGRESS_ID = 1

    fun channel(context: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, Text.t("Descargas"), NotificationManager.IMPORTANCE_LOW))
    }

    private fun builder(context: Context): Notification.Builder {
        channel(context)
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(context)
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return b.setSmallIcon(android.R.drawable.stat_sys_download).setContentIntent(open).setOnlyAlertOnce(true)
    }

    fun progress(context: Context): Notification {
        val (count, fraction) = Downloads.summary()
        val active = Downloads.allItems().firstOrNull { it.state == Downloads.DOWNLOADING }
        val title = if (count == 1 && active != null) Text.t("Descargando {0}", active.json.optString("title")) else Text.t("{0} descargas en curso", count)
        return builder(context).setContentTitle(title).setOngoing(true)
            .setProgress(1000, (fraction * 1000).toInt(), fraction <= 0).build()
    }

    fun finished(context: Context, item: Downloads.Item, ok: Boolean) {
        if (!Downloads.notifyWhenDone || MainActivity.instance?.isForeground == true) return
        val n = builder(context)
            .setSmallIcon(if (ok) android.R.drawable.stat_sys_download_done else android.R.drawable.stat_notify_error)
            .setContentTitle(Text.t(if (ok) "Descarga terminada" else "Descarga fallida"))
            .setContentText(item.json.optString("title")).setAutoCancel(true).build()
        try {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(item.id.hashCode(), n)
        } catch (_: SecurityException) { }
    }
}

/** Keeps downloads going while the app is in the background. */
class DownloadService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = Notify.progress(this)
        if (Build.VERSION.SDK_INT >= 29) startForeground(Notify.PROGRESS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(Notify.PROGRESS_ID, n)
        return START_NOT_STICKY
    }

    companion object {
        private var running = false

        fun start(context: Context) {
            if (running) return
            running = true
            val i = Intent(context, DownloadService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(i) else context.startService(i)
            } catch (e: Exception) {
                running = false
                AppLog.write("downloads", "No se pudo iniciar el servicio: $e")
            }
        }

        fun stop(context: Context) {
            if (!running) return
            running = false
            context.stopService(Intent(context, DownloadService::class.java))
        }

        fun refresh(context: Context) {
            if (!running) return
            try {
                (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(Notify.PROGRESS_ID, Notify.progress(context))
            } catch (_: SecurityException) { }
        }
    }
}
