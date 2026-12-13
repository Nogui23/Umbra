package io.github.nogui23.umbra

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/**
 * Export of downloaded movies and episodes to a .zip that holds no account data, and its import on another device.
 * Port of src/Umbra.Core/LibraryArchive.cs, with the same layout, so a library exported on Windows imports here and
 * the other way round: umbra-library.json ({ Format, Version, Items: [{ Title, Subtitle, IsEpisode, Series, FileName,
 * Video, Size, Image, Info }] }), videos/001.mkv, art/001-poster.jpg.
 */
object LibraryArchive {
    /** Account of imported items: they belong to no account, and their progress is kept apart. */
    const val LOCAL_ACCOUNT = "library"
    private const val MANIFEST = "umbra-library.json"
    private const val FORMAT = "umbra-library"
    private const val MAX_ART = 12L shl 20
    private const val MAX_MANIFEST = 16L shl 20

    /** Fields of the saved details: camelCase in the app, PascalCase in the archive (as Windows writes them). */
    private val INFO_TEXT = listOf("plot", "genre", "director", "cast", "releaseDate", "duration", "country", "seriesPlot")

    private fun event(activity: MainActivity, o: JSONObject) = activity.emit("library", o)

    private fun notUmbra() = IllegalStateException(Text.t("Este archivo no es una biblioteca exportada desde Umbra."))

    /** Episodes are titled «Serie · T1 E2»: the series is what comes before the last separator. */
    private fun seriesOf(item: JSONObject): String {
        if (!item.optBoolean("isEpisode")) return ""
        val title = item.optString("title")
        val cut = title.lastIndexOf(" · ")
        return if (cut > 0) title.substring(0, cut) else title
    }

    // ----- Export -----

    fun export(activity: MainActivity, ids: JSONArray, fileName: String) {
        val items = (0 until ids.length()).mapNotNull { Downloads.find(ids.getString(it)) }
            .filter { it.state == Downloads.COMPLETED && File(it.filePath).isFile }
        if (items.isEmpty()) {
            event(activity, JSONObject().put("op", "export").put("state", "error").put("error", Text.t("No hay nada que exportar.")))
            return
        }
        val name = Downloads.safeName(fileName.ifBlank {
            "Umbra-biblioteca-" + SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date())
        }).removeSuffix(".zip") + ".zip"
        val target = File(Storage.exportDir(activity), name)
        val part = File(target.path + ".part")
        val total = items.sumOf { File(it.filePath).length() }.coerceAtLeast(1)
        var done = 0L
        var last = 0L
        try {
            val free = Storage.freeSpace(target.parentFile!!)
            if (free in 0 until total) throw IllegalStateException(Text.t("No hay espacio suficiente ({0} libres).", Text.size(free)))
            ZipOutputStream(part.outputStream().buffered(1 shl 16)).use { zip ->
                val list = JSONArray()
                items.forEachIndexed { n, item ->
                    val prefix = String.format(Locale.ROOT, "%03d", n + 1)
                    val video = File(item.filePath)
                    val json = item.json

                    // Pictures saved on the device go in the archive; those still on the web are left out, since
                    // their address could point at the provider.
                    fun art(value: String, tag: String): String {
                        if (!value.startsWith("/local/art/")) return ""
                        val file = File(Storage.art(activity), value.removePrefix("/local/art/"))
                        if (!file.isFile || file.name.contains("..")) return ""
                        val entry = "art/$prefix-$tag.${file.extension.lowercase()}"
                        val e = ZipEntry(entry).apply { method = ZipEntry.STORED; size = file.length(); compressedSize = file.length(); crc = crc(file) }
                        zip.putNextEntry(e); file.inputStream().use { it.copyTo(zip) }; zip.closeEntry()
                        return entry
                    }

                    val o = JSONObject()
                        .put("Title", json.optString("title"))
                        .put("Subtitle", json.optString("subtitle"))
                        .put("IsEpisode", json.optBoolean("isEpisode"))
                        .put("Series", seriesOf(json))
                        .put("FileName", video.name)
                        .put("Video", "videos/$prefix.${video.extension.lowercase()}")
                        .put("Size", video.length())
                    val image = art(json.optString("image"), "image")
                    o.put("Image", image)
                    json.optJSONObject("info")?.let { info ->
                        val out = JSONObject()
                        for (k in INFO_TEXT) out.put(k.replaceFirstChar { it.uppercase() }, info.optString(k))
                        out.put("Rating", info.optDouble("rating", 0.0).takeIf { !it.isNaN() } ?: 0.0)
                        val poster = info.optString("poster")
                        out.put("Poster", if (poster == json.optString("image") && image.isNotEmpty()) image else art(poster, "poster"))
                        out.put("Backdrop", art(info.optString("backdrop"), "backdrop"))
                        o.put("Info", out)
                    }
                    list.put(o)

                    // Video is already compressed: storing it as it is is much faster and just as small.
                    val entry = ZipEntry(o.getString("Video")).apply {
                        method = ZipEntry.STORED; size = video.length(); compressedSize = video.length(); crc = crc(video)
                    }
                    zip.putNextEntry(entry)
                    video.inputStream().use { input ->
                        val buf = ByteArray(1 shl 17)
                        while (true) {
                            val r = input.read(buf)
                            if (r < 0) break
                            zip.write(buf, 0, r)
                            done += r
                            val now = System.currentTimeMillis()
                            if (now - last > 500) {
                                last = now
                                event(activity, JSONObject().put("op", "export").put("state", "progress").put("progress", done.toDouble() / total))
                            }
                        }
                    }
                    zip.closeEntry()
                }
                zip.putNextEntry(ZipEntry(MANIFEST))
                zip.write(JSONObject().put("Format", FORMAT).put("Version", 1).put("Items", list).toString(2).toByteArray())
                zip.closeEntry()
            }
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) throw java.io.IOException(target.path)
            event(activity, JSONObject().put("op", "export").put("state", "done").put("path", target.path).put("count", items.size))
        } catch (e: Exception) {
            part.delete()
            AppLog.write("library", "No se pudo exportar: $e")
            event(activity, JSONObject().put("op", "export").put("state", "error").put("error", e.message ?: e.toString()))
        }
    }

    private fun crc(file: File): Long {
        val c = java.util.zip.CRC32()
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 17)
            while (true) { val r = input.read(buf); if (r < 0) break; c.update(buf, 0, r) }
        }
        return c.value
    }

    // ----- Import -----

    /** A property of the archive's JSON, whatever its case (Windows writes PascalCase). */
    private fun JSONObject.any(name: String): Any? {
        if (has(name)) return opt(name)
        val k = keys().asSequence().firstOrNull { it.equals(name, ignoreCase = true) } ?: return null
        return opt(k)
    }

    private fun JSONObject.text(name: String): String = (any(name) as? String) ?: ""

    /**
     * Adds the contents of a .zip made by an export (here or on Windows) to the library: videos go to the download
     * folder, what is already there (same title and size) is skipped. Events: 'library' { op: import, state, … }.
     */
    fun import(activity: MainActivity, path: String) {
        val source = File(path)
        try {
            if (!source.isFile) throw java.io.FileNotFoundException(path)
            ZipFile(source).use { zip ->
                val manifest = zip.getEntry(MANIFEST) ?: throw notUmbra()
                if (manifest.size > MAX_MANIFEST) throw notUmbra()
                val root = try {
                    JSONObject(zip.getInputStream(manifest).use { String(it.readBytesLimited(MAX_MANIFEST), Charsets.UTF_8) })
                } catch (e: Exception) { throw notUmbra() }
                val items = (root.any("Items") as? JSONArray) ?: JSONArray()
                if (root.text("Format") != FORMAT || items.length() == 0) throw notUmbra()
                if (((root.any("Version") as? Number)?.toInt() ?: 1) > 1)
                    throw IllegalStateException(Text.t("Este archivo se exportó con una versión más nueva de Umbra."))

                // Only entries the list names, and only from the two folders the export writes.
                fun find(name: String, folder: String): ZipEntry? =
                    if (name.startsWith("$folder/") && !name.contains("..") && !name.contains('\\')) zip.getEntry(name)?.takeIf { !it.isDirectory } else null

                // Only videos: a file with any other extension is never written to the device.
                val wanted = (0 until items.length()).mapNotNull { i ->
                    val o = items.optJSONObject(i) ?: return@mapNotNull null
                    val video = o.text("Video")
                    if (!Downloads.isVideoExtension(video.substringAfterLast('.', ""))) return@mapNotNull null
                    find(video, "videos")?.let { o to it }
                }
                val total = wanted.sumOf { it.second.size.coerceAtLeast(0) }.coerceAtLeast(1)
                var done = 0L
                var last = 0L
                var added = 0
                var skipped = 0
                for ((o, entry) in wanted) {
                    val title = o.text("Title")
                    val subtitle = o.text("Subtitle")
                    val size = entry.size
                    val known = Downloads.allItems().any {
                        it.state == Downloads.COMPLETED && it.json.optString("title") == title && it.json.optString("subtitle") == subtitle &&
                            File(it.filePath).let { f -> f.isFile && f.length() == size }
                    }
                    if (known) { skipped++; done += size; continue }

                    val id = UUID.randomUUID().toString().replace("-", "")
                    val isEpisode = o.any("IsEpisode") == true
                    val name = o.text("FileName").substringBeforeLast('.').ifBlank { title }
                    val ext = entry.name.substringAfterLast('.', "mp4")
                    val dest = File(Downloads.newFilePath(if (isEpisode) o.text("Series") else null, name, ext))
                    dest.parentFile?.mkdirs()
                    val free = Storage.freeSpace(dest.parentFile!!)
                    if (free in 0 until size) throw IllegalStateException(Text.t("No hay espacio suficiente ({0} libres).", Text.size(free)))
                    val tmp = File(dest.path + ".part")
                    val art = mutableListOf<File>()
                    try {
                        var written = 0L
                        zip.getInputStream(entry).use { input ->
                            tmp.outputStream().use { out ->
                                val buf = ByteArray(1 shl 17)
                                while (true) {
                                    val r = input.read(buf)
                                    if (r < 0) break
                                    written += r
                                    // Never more than the archive says the file holds.
                                    if (size >= 0 && written > size) throw notUmbra()
                                    out.write(buf, 0, r)
                                    done += r
                                    val now = System.currentTimeMillis()
                                    if (now - last > 500) {
                                        last = now
                                        event(activity, JSONObject().put("op", "import").put("state", "progress").put("progress", done.toDouble() / total))
                                    }
                                }
                            }
                        }
                        if (!tmp.renameTo(dest)) throw java.io.IOException(dest.path)

                        fun picture(inZip: String): String {
                            val e = find(inZip, "art") ?: return ""
                            if (e.size !in 1..MAX_ART) return ""
                            val bytes = zip.getInputStream(e).use { it.readBytesLimited(MAX_ART) }
                            if (!Downloads.looksLikeImage(bytes)) return ""
                            val ext2 = inZip.substringAfterLast('.', "jpg").lowercase().takeIf { it in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp") } ?: "jpg"
                            val f = File(Storage.art(activity), "$id-${Integer.toHexString(inZip.hashCode())}.$ext2")
                            f.writeBytes(bytes)
                            art.add(f)
                            return "/local/art/${f.name}"
                        }

                        val image = picture(o.text("Image"))
                        val item = JSONObject()
                            .put("id", id).put("accountId", LOCAL_ACCOUNT).put("key", "local:$id")
                            .put("isEpisode", isEpisode).put("title", title).put("subtitle", subtitle)
                            .put("group", if (isEpisode) o.text("Series") else "")
                            .put("image", image).put("filePath", dest.path)
                            .put("added", System.currentTimeMillis()).put("state", Downloads.COMPLETED)
                            .put("total", dest.length()).put("received", dest.length()).put("error", "")
                        (o.any("Info") as? JSONObject)?.let { inInfo ->
                            val info = JSONObject()
                            for (k in INFO_TEXT) info.put(k, inInfo.text(k))
                            info.put("rating", (inInfo.any("Rating") as? Number)?.toDouble() ?: 0.0)
                            val poster = inInfo.text("Poster")
                            info.put("poster", if (poster == o.text("Image")) image else picture(poster))
                            info.put("backdrop", picture(inInfo.text("Backdrop")))
                            item.put("info", info)
                        }
                        activity.runOnUiThread { Downloads.addImported(item) }
                        added++
                    } catch (e: Exception) {
                        (art + tmp + dest).forEach { it.delete() }
                        throw e
                    }
                }
                event(activity, JSONObject().put("op", "import").put("state", "done").put("count", added).put("skipped", skipped))
            }
        } catch (e: Exception) {
            AppLog.write("library", "No se pudo importar: $e")
            val message = if (e is java.util.zip.ZipException) notUmbra().message else e.message
            event(activity, JSONObject().put("op", "import").put("state", "error").put("error", message ?: e.toString()))
        }
    }

    private fun java.io.InputStream.readBytesLimited(limit: Long): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(1 shl 16)
        while (true) {
            val r = read(buf)
            if (r < 0) break
            out.write(buf, 0, r)
            if (out.size() > limit) throw notUmbra()
        }
        return out.toByteArray()
    }
}
