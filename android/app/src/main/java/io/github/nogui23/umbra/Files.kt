package io.github.nogui23.umbra

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * The few files the user handles on a TV: backups and exported libraries (written to Download/Umbra) and pictures or
 * .zip files picked from the Download folder or a USB drive. Paths from the page are only read inside those places.
 */
object Files {

    /** Where files can be picked from. */
    fun roots(context: Context): JSONArray {
        val out = JSONArray()
        val seen = HashSet<String>()
        // Labels are Spanish texts the page translates; {0} is replaced by "n".
        fun add(label: String, dir: File?, n: Int = 0) {
            if (dir == null || !dir.isDirectory) return
            val path = dir.canonicalPath
            if (seen.add(path)) out.put(JSONObject().put("label", label).put("n", n).put("path", path))
        }
        add("Exportaciones de Umbra", Storage.exportDir(context))
        @Suppress("DEPRECATION")
        add("Descargas del sistema", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS))
        // USB drives and SD cards: the root of each volume (readable with the storage permission on Fire OS 5–7)
        // and Umbra's own folder in it, which is always readable.
        context.getExternalFilesDirs(null).filterNotNull().drop(1).forEachIndexed { i, appDir ->
            add("USB / tarjeta {0}", volumeRoot(appDir), i + 1)
            add("USB / tarjeta {0} · carpeta de Umbra", appDir, i + 1)
        }
        add("Archivos de Umbra", context.getExternalFilesDir(null))
        return out
    }

    /** /storage/XXXX-XXXX/Android/data/<pkg>/files → /storage/XXXX-XXXX */
    private fun volumeRoot(appDir: File): File? {
        val p = appDir.path
        val i = p.indexOf("/Android/data/")
        return if (i > 0) File(p.substring(0, i)) else null
    }

    private fun allowed(context: Context, file: File): Boolean {
        val path = try { file.canonicalPath } catch (_: Exception) { return false }
        val roots = roots(context)
        for (i in 0 until roots.length()) {
            val root = roots.getJSONObject(i).getString("path")
            if (path == root || path.startsWith("$root/")) return true
        }
        return false
    }

    /** Folders and files with one of the extensions ("zip,json"), folders first. */
    fun list(context: Context, path: String, extensions: String): JSONObject {
        val dir = File(path)
        val result = JSONObject().put("path", path)
        if (!allowed(context, dir) || !dir.isDirectory) return result.put("ok", false).put("entries", JSONArray())
        val exts = extensions.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
        val entries = (dir.listFiles() ?: emptyArray())
            .filter { !it.name.startsWith(".") && (it.isDirectory || exts.isEmpty() || it.extension.lowercase() in exts) }
            .sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() }))
        val arr = JSONArray()
        entries.take(500).forEach {
            arr.put(JSONObject().put("name", it.name).put("path", it.path).put("dir", it.isDirectory)
                .put("size", if (it.isFile) it.length() else 0).put("modified", it.lastModified()))
        }
        return result.put("ok", dir.canRead()).put("entries", arr)
            .put("parent", dir.parentFile?.takeIf { allowed(context, it) }?.path ?: JSONObject.NULL)
    }

    fun readText(context: Context, path: String): String? {
        val f = File(path)
        if (!allowed(context, f) || !f.isFile || f.length() > 64L shl 20) return null
        return try { f.readText() } catch (_: Exception) { null }
    }

    fun writeExport(context: Context, name: String, text: String): String? = try {
        val safe = Downloads.safeName(name)
        val f = File(Storage.exportDir(context), safe)
        f.writeText(text)
        f.path
    } catch (e: Exception) {
        AppLog.write("files", "No se pudo guardar $name: $e")
        null
    }

    fun importPhoto(context: Context, path: String, id: String): String? {
        val f = File(path)
        if (!allowed(context, f) || !f.isFile || f.length() > 20L shl 20) return null
        return try {
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.path, opts)
            var sample = 1
            while (opts.outWidth / sample > 1024 || opts.outHeight / sample > 1024) sample *= 2
            val bmp = BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
            val side = minOf(bmp.width, bmp.height)
            val square = Bitmap.createBitmap(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side)
            val scaled = Bitmap.createScaledBitmap(square, 256, 256, true)
            val safeId = id.filter { it.isLetterOrDigit() }.take(40)
            val out = File(Storage.photos(context), "$safeId.png")
            out.outputStream().use { scaled.compress(Bitmap.CompressFormat.PNG, 100, it) }
            "/local/photos/${out.name}?v=${System.currentTimeMillis()}"
        } catch (e: Exception) {
            AppLog.write("files", "No se pudo leer la foto: $e")
            null
        }
    }

    /** A profile photo as PNG in base64 (for backups, as Windows keeps them), or "" when there is none. */
    fun photoBase64(context: Context, id: String): String {
        val f = File(Storage.photos(context), id.filter { it.isLetterOrDigit() }.take(40) + ".png")
        return try { if (f.isFile && f.length() <= 2L shl 20) android.util.Base64.encodeToString(f.readBytes(), android.util.Base64.NO_WRAP) else "" } catch (_: Exception) { "" }
    }

    /** Saves a profile photo from a backup: only a real PNG of a sensible size. Returns /local/photos/… or null. */
    fun savePhotoBase64(context: Context, id: String, base64: String): String? = try {
        val png = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
        val signature = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        if (png.size > 2 shl 20 || png.size < 8 || !png.copyOfRange(0, 8).contentEquals(signature)) null
        else {
            val out = File(Storage.photos(context), id.filter { it.isLetterOrDigit() }.take(40) + ".png")
            out.writeBytes(png)
            "/local/photos/${out.name}"
        }
    } catch (_: Exception) { null }
}
