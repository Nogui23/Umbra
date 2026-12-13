package io.github.nogui23.umbra

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream

/**
 * Pictures kept on the device (posters of downloads, profile photos), shown by the page as /local/<area>/<name>.
 * Only files inside the app's own folders are served, never an arbitrary path.
 */
class LocalFiles(private val context: Context) {

    fun serve(url: Uri): WebResourceResponse {
        if (url.path == "/local/file") return serveFolderPicture(url.getQueryParameter("p") ?: "")
        val parts = url.path?.removePrefix("/local/")?.split('/') ?: emptyList()
        if (parts.size < 2) return notFound()
        val area = parts[0]
        val name = parts.drop(1).joinToString("/")
        if (name.contains("..")) return notFound()
        val dir = Storage.area(context, area) ?: return notFound()
        val file = File(dir, name)
        if (!file.canonicalPath.startsWith(dir.canonicalPath + File.separator) || !file.isFile) return notFound()
        val mime = when (file.extension.lowercase()) {
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "bmp" -> "image/bmp"
            "json" -> "application/json"
            else -> "image/jpeg"
        }
        return WebResourceResponse(mime, null, 200, "OK", mapOf("Cache-Control" to "max-age=86400"), FileInputStream(file))
    }

    /** A picture next to the videos of a «Carpeta o NAS» account (only inside folders that were scanned). */
    private fun serveFolderPicture(path: String): WebResourceResponse {
        val file = File(path)
        val canonical = try { file.canonicalPath } catch (_: Exception) { return notFound() }
        val inside = synchronized(FolderBrowser.allowedRoots) { FolderBrowser.allowedRoots.any { canonical.startsWith("$it/") } }
        val ext = file.extension.lowercase()
        if (!inside || !file.isFile || ext !in setOf("jpg", "jpeg", "png", "webp") || file.length() > 20L shl 20) return notFound()
        val mime = when (ext) { "png" -> "image/png"; "webp" -> "image/webp"; else -> "image/jpeg" }
        return WebResourceResponse(mime, null, 200, "OK", mapOf("Cache-Control" to "max-age=3600"), FileInputStream(file))
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
}

/** Where things are kept. */
object Storage {
    fun art(context: Context): File = File(context.filesDir, "art").apply { mkdirs() }
    fun photos(context: Context): File = File(context.filesDir, "photos").apply { mkdirs() }

    fun area(context: Context, name: String): File? = when (name) {
        "art" -> art(context)
        "photos" -> photos(context)
        else -> null
    }

    /**
     * Places where downloads can go: the device's own storage and any USB drive or SD card, each in Umbra's folder
     * (Android/data/<app>/files/Movies), which needs no permission. Index 0 is the device itself.
     */
    fun downloadRoots(context: Context): List<File> =
        context.getExternalFilesDirs(android.os.Environment.DIRECTORY_MOVIES).filterNotNull().ifEmpty {
            listOf(File(context.filesDir, "Movies"))
        }

    fun freeSpace(dir: File): Long = try {
        var d: File? = dir
        while (d != null && !d.exists()) d = d.parentFile
        d?.usableSpace ?: -1
    } catch (_: Exception) { -1 }

    /** Public Download folder (backups and exported libraries), or the app's own one when it cannot be written. */
    fun exportDir(context: Context): File {
        @Suppress("DEPRECATION")
        val pub = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS)
        try {
            val dir = File(pub, "Umbra")
            if ((dir.exists() || dir.mkdirs()) && dir.canWrite()) return dir
        } catch (_: Exception) { }
        return File(context.getExternalFilesDir(null) ?: context.filesDir, "Export").apply { mkdirs() }
    }
}
