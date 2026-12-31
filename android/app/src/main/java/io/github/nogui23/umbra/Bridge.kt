package io.github.nogui23.umbra

import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.provider.Settings as SystemSettings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * window.UmbraNative in the page. Called from the WebView's own thread: anything that touches views goes to the main
 * thread, anything slow to a worker, with the answer sent back as an event (U.native.emit).
 */
class Bridge(private val activity: MainActivity) {

    companion object {
        /** Only files of the releases of this repository are ever installed. */
        const val RELEASE_FILES = "https://github.com/Nogui23/Umbra/releases/download/"
    }

    private val worker = Executors.newCachedThreadPool()
    private val player get() = activity.player

    // ----- App -----

    @JavascriptInterface
    fun info(): String = JSONObject()
        .put("version", BuildConfig.VERSION_NAME)
        .put("sdk", Build.VERSION.SDK_INT)
        .put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
        .put("fireTv", activity.packageManager.hasSystemFeature("amazon.hardware.fire_tv"))
        .put("tv", isTv())
        .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "")
        .toString()

    /** A TV or a box connected to one, whatever the size of its page: the page never uses the phone layout there. */
    private fun isTv(): Boolean {
        val features = activity.packageManager
        val mode = activity.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK
        return mode == Configuration.UI_MODE_TYPE_TELEVISION ||
            features.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            features.hasSystemFeature("amazon.hardware.fire_tv") ||
            !features.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
    }

    @JavascriptInterface
    fun ready() {
        activity.runOnUiThread { activity.onPageReady() }
    }

    /** The WebView and what the system bars and the cutout hide of it: see MainActivity.safeArea. */
    @JavascriptInterface
    fun safeArea(): String = activity.safeArea

    @JavascriptInterface
    fun exit() = activity.runOnUiThread { activity.finishAndRemoveTask() }

    @JavascriptInterface
    fun showKeyboard() = activity.showKeyboard()

    @JavascriptInterface
    fun hideKeyboard() = activity.hideKeyboard()

    @JavascriptInterface
    fun keepScreenOn(on: Boolean) = activity.keepScreenOn(on)

    @JavascriptInterface
    fun log(message: String) = AppLog.write("js", message)

    @JavascriptInterface
    fun logText(): String = AppLog.text()

    /** Values of the page's settings that the native side uses too. */
    @JavascriptInterface
    fun settings(json: String) {
        val o = JSONObject(json)
        o.optString("userAgent").takeIf { it.isNotBlank() }?.let { Settings.userAgent = it }
        o.optString("language").takeIf { it.isNotBlank() }?.let { Settings.language = it }
        Downloads.configure(o.optJSONObject("downloads") ?: JSONObject())
    }

    // ----- Secrets -----

    @JavascriptInterface
    fun protect(value: String): String = Secret.protect(value)

    @JavascriptInterface
    fun unprotect(value: String): String = Secret.unprotect(value)

    // ----- Player -----

    @JavascriptInterface
    fun pLoad(url: String, startMs: Double, userAgent: String, cachingMs: Int, gen: Int) =
        player.load(url, startMs.toLong(), userAgent, cachingMs, gen)

    @JavascriptInterface fun pPlay() = player.play()
    @JavascriptInterface fun pPause() = player.pause()
    @JavascriptInterface fun pStop() = player.stop()
    @JavascriptInterface fun pSeek(ms: Double) = player.seek(ms.toLong())
    @JavascriptInterface fun pTime(): Double = player.time.toDouble()
    @JavascriptInterface fun pLength(): Double = player.length.toDouble()
    @JavascriptInterface fun pIsPlaying(): Boolean = player.playing
    @JavascriptInterface fun pTracks(type: String): String = player.tracks(type)
    @JavascriptInterface fun pSelect(type: String, id: Int) = player.selectTrack(type, id)
    @JavascriptInterface fun pAspect(i: Int) = player.setAspect(i)
    @JavascriptInterface fun pRate(rate: Double) = player.setRate(rate.toFloat())
    @JavascriptInterface fun pVolume(v: Int) = player.setVolume(v)

    // ----- Downloads -----

    @JavascriptInterface fun dlList(): String = Downloads.list()
    @JavascriptInterface fun dlCanDownload(url: String): Boolean = Downloads.canDownload(url)
    @JavascriptInterface fun dlPause(id: String) = activity.runOnUiThread { Downloads.pause(id) }
    @JavascriptInterface fun dlResume(id: String) = activity.runOnUiThread { Downloads.resume(id) }
    @JavascriptInterface fun dlRemove(id: String) = activity.runOnUiThread { Downloads.remove(id) }
    @JavascriptInterface fun dlSuspend(on: Boolean) = Downloads.setSuspended(on)

    @JavascriptInterface
    fun dlEnqueue(json: String) = activity.runOnUiThread { Downloads.enqueue(JSONObject(json)) }

    @JavascriptInterface
    fun dlSetInfo(id: String, json: String) = activity.runOnUiThread { Downloads.setInfo(id, JSONObject(json)) }

    /** Places downloads can go: [{ index, label, path, free, removable }]. */
    @JavascriptInterface
    fun dlFolders(): String {
        val out = JSONArray()
        Storage.downloadRoots(activity).forEachIndexed { i, dir ->
            val removable = i > 0
            out.put(JSONObject().put("index", i).put("path", File(dir, "Umbra").path)
                .put("free", Storage.freeSpace(dir)).put("removable", removable))
        }
        return out.toString()
    }

    // ----- Library -----

    /** Exports the given items to a .zip in the Download folder; progress and result come as 'libraryExport' events. */
    @JavascriptInterface
    fun libExport(idsJson: String, fileName: String) = worker.execute {
        LibraryArchive.export(activity, JSONArray(idsJson), fileName)
    }

    @JavascriptInterface
    fun libImport(path: String) = worker.execute { LibraryArchive.import(activity, path) }

    // ----- Files: backups, exported libraries, profile photos -----

    /** Folders the user can pick files from (Download, USB drives…): [{ label, path }]. */
    @JavascriptInterface
    fun fileRoots(): String = Files.roots(activity).toString()

    @JavascriptInterface
    fun listFiles(path: String, extensions: String): String = Files.list(activity, path, extensions).toString()

    @JavascriptInterface
    fun readText(path: String): String? = Files.readText(activity, path)

    /** Writes a file to the export folder and returns its path (or null). */
    @JavascriptInterface
    fun writeExport(name: String, text: String): String? = Files.writeExport(activity, name, text)

    /** Copies a picture (JPG / PNG) to the app as a profile photo, as PNG cropped to a square; returns /local/photos/… */
    @JavascriptInterface
    fun importPhoto(path: String, id: String): String? = Files.importPhoto(activity, path, id)

    @JavascriptInterface
    fun deletePhoto(id: String) { File(Storage.photos(activity), id.filter { it.isLetterOrDigit() }.take(40) + ".png").delete() }

    @JavascriptInterface
    fun photoBase64(id: String): String = Files.photoBase64(activity, id)

    @JavascriptInterface
    fun savePhotoBase64(id: String, base64: String): String? = Files.savePhotoBase64(activity, id, base64)

    @JavascriptInterface
    fun needsStoragePermission(): Boolean = activity.needsStoragePermission()

    @JavascriptInterface
    fun askStoragePermission() = activity.runOnUiThread { activity.askStoragePermission() }

    @JavascriptInterface
    fun needsMediaPermission(): Boolean = activity.needsMediaPermission()

    @JavascriptInterface
    fun askMediaPermission() = activity.runOnUiThread { activity.askMediaPermission() }

    // ----- Folders and NAS (folder source) -----

    /** Lists a folder of the device / USB drive, or of a NAS (smb://user:pass@host/share/…), as a 'folder' event. */
    @JavascriptInterface
    fun browse(requestId: String, location: String) = worker.execute {
        val result = try {
            JSONObject().put("ok", true).put("entries", FolderBrowser.list(activity, location))
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: e.toString())
        }
        activity.emit("folder", result.put("id", requestId))
    }

    /** All videos and pictures under a folder, as a 'folderScan' event { id, ok, files | error }. */
    @JavascriptInterface
    fun scanFolder(requestId: String, location: String) = worker.execute {
        val result = try {
            JSONObject().put("ok", true).put("files", FolderBrowser.scan(activity, location))
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.message ?: e.toString())
        }
        activity.emit("folderScan", result.put("id", requestId))
    }

    // ----- Updates -----

    /**
     * Downloads the APK of a newer version, checks its size and SHA-256 against what GitHub says, and installs it.
     * On Android 12+ Umbra updates itself without asking again (the user already accepted in the app); before that,
     * the system shows its own "Install?" screen. Events: 'update' { state, progress, error }.
     */
    @JavascriptInterface
    fun installUpdate(url: String, version: String, size: String, sha256: String) = worker.execute {
        try {
            if (!url.startsWith(RELEASE_FILES)) throw IllegalArgumentException("Dirección no válida")
            val expectedSize = size.toLongOrNull() ?: 0L
            val dir = File(activity.cacheDir, "update").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val file = File(dir, "Umbra-${version.filter { it.isDigit() || it == '.' }}.apk")
            val digest = java.security.MessageDigest.getInstance("SHA-256")
            var have = 0L
            val req = Request.Builder().url(url).header("User-Agent", "Umbra/${BuildConfig.VERSION_NAME}").build()
            Http.client(activity).newCall(req).execute().use { r ->
                if (!r.isSuccessful) throw java.io.IOException("HTTP ${r.code}")
                val total = r.body?.contentLength()?.takeIf { it > 0 } ?: expectedSize
                var last = 0L
                r.body!!.byteStream().use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(1 shl 16)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            digest.update(buf, 0, n)
                            have += n
                            val now = System.currentTimeMillis()
                            if (now - last > 400 && total > 0) {
                                last = now
                                activity.emit("update", JSONObject().put("state", "downloading").put("progress", have.toDouble() / total))
                            }
                        }
                    }
                }
            }
            val sha = digest.digest().joinToString("") { "%02x".format(it) }
            if ((expectedSize > 0 && have != expectedSize) || (sha256.isNotEmpty() && !sha.equals(sha256, ignoreCase = true))) {
                file.delete()
                throw java.io.IOException(Text.t("La actualización se ha descargado mal. Inténtalo otra vez."))
            }
            install(file)
        } catch (e: Exception) {
            AppLog.write("update", "No se pudo actualizar: $e")
            activity.emit("update", JSONObject().put("state", "error").put("error", e.message ?: e.toString()))
        }
    }

    private fun install(file: File) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            activity.emit("update", JSONObject().put("state", "permission"))
            activity.runOnUiThread {
                try {
                    activity.startActivity(Intent(SystemSettings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
                } catch (_: Exception) { }
            }
            return
        }
        if (Build.VERSION.SDK_INT >= 31) {
            installSession(file)
            return
        }
        activity.emit("update", JSONObject().put("state", "installing"))
        val uri = if (Build.VERSION.SDK_INT >= 24) FileProvider.getUriForFile(activity, "${activity.packageName}.files", file) else Uri.fromFile(file)
        @Suppress("DEPRECATION")
        val intent = Intent(Intent.ACTION_INSTALL_PACKAGE).setData(uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.runOnUiThread {
            try {
                activity.startActivity(intent)
            } catch (e: Exception) {
                activity.emit("update", JSONObject().put("state", "error").put("error", e.message ?: e.toString()))
            }
        }
    }

    /**
     * Android 12+: an app may update itself without the "Install?" screen. The result comes back to MainActivity
     * (ACTION_INSTALL_STATUS); when it worked, the system closes Umbra and opens the new version.
     */
    @androidx.annotation.RequiresApi(31)
    private fun installSession(file: File) {
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(activity.packageName)
            setSize(file.length())
            setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                file.inputStream().use { input ->
                    session.openWrite("umbra.apk", 0, file.length()).use { out ->
                        input.copyTo(out, 1 shl 16)
                        session.fsync(out)
                    }
                }
                activity.emit("update", JSONObject().put("state", "installing").put("waiting", true))
                // Android does not let Umbra open itself again after the update: UpdateReceiver says so with a notification.
                UpdateReceiver.expect(activity, file.nameWithoutExtension.removePrefix("Umbra-"))
                val status = Intent(activity, MainActivity::class.java).setAction(MainActivity.ACTION_INSTALL_STATUS)
                val pending = PendingIntent.getActivity(activity, id, status, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(pending.intentSender)
            }
        } catch (e: Exception) {
            try { installer.abandonSession(id) } catch (_: Exception) { }
            throw e
        }
    }
}
