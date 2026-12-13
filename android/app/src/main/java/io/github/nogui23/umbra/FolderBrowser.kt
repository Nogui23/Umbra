package io.github.nogui23.umbra

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.videolan.libvlc.Media
import org.videolan.libvlc.interfaces.IMedia
import java.io.File

/**
 * Lists the folders of a «Carpeta o NAS» account. A folder of the device or a USB drive is read directly; a NAS
 * (smb://, also nfs:// or ftp://) is browsed through VLC, which plays the files from the same address afterwards.
 * Entry: { name, url, dir, size }.
 */
object FolderBrowser {

    fun list(activity: MainActivity, location: String): JSONArray {
        val out = JSONArray()
        if (location.contains("://") && !location.startsWith("file://")) {
            val media = Media(activity.player.libVlc, Uri.parse(if (location.endsWith("/")) location else "$location/"))
            try {
                // Synchronous parse of a network folder: its entries become sub-items.
                val parsed = media.parse(IMedia.Parse.ParseNetwork or IMedia.Parse.FetchNetwork)
                val sub = media.subItems()
                try {
                    for (i in 0 until sub.count) {
                        val m = sub.getMediaAt(i)
                        val uri = m.uri?.toString() ?: continue
                        val name = Uri.decode(uri.trimEnd('/').substringAfterLast('/'))
                        val dir = m.type == IMedia.Type.Directory
                        out.put(JSONObject().put("name", name).put("url", uri).put("dir", dir).put("size", 0))
                        m.release()
                    }
                } finally {
                    sub.release()
                }
                if (out.length() == 0 && !parsed) {
                    throw IllegalStateException(Text.t("No se pudo abrir la carpeta. Revisa la dirección, el usuario y la contraseña."))
                }
            } finally {
                media.release()
            }
            return out
        }
        val dir = File(location.removePrefix("file://"))
        if (!dir.isDirectory) throw IllegalStateException(Text.t("No se encuentra la carpeta."))
        if (!dir.canRead()) throw IllegalStateException(Text.t("Umbra no tiene permiso para leer esta carpeta."))
        (dir.listFiles() ?: emptyArray()).filter { !it.name.startsWith(".") }.forEach {
            out.put(JSONObject().put("name", it.name).put("url", it.path).put("dir", it.isDirectory).put("size", if (it.isFile) it.length() else 0))
        }
        return out
    }

    private val VIDEO = setOf("mp4", "mkv", "avi", "mov", "wmv", "m4v", "flv", "webm", "mpg", "mpeg", "ts", "m2ts")
    private val PICTURE = setOf("jpg", "jpeg", "png", "webp")
    private const val MAX_FILES = 20000
    private const val MAX_DEPTH = 8

    /** Address without user and password, which the page adds again when it plays the file. */
    private fun withoutAuth(url: String): String = url.replace(Regex("^([a-z]+://)[^/@]*@", RegexOption.IGNORE_CASE), "$1")

    /**
     * Every video and picture under a folder (device, USB drive or NAS), for a «Carpeta o NAS» account:
     * [{ path, size, modified }]. Hidden folders are skipped; at most 20 000 files, 8 levels deep.
     */
    fun scan(activity: MainActivity, location: String): JSONArray {
        val out = JSONArray()
        fun wanted(name: String) = name.substringAfterLast('.', "").lowercase().let { it in VIDEO || it in PICTURE }
        if (location.contains("://") && !location.startsWith("file://")) {
            fun walk(url: String, depth: Int) {
                if (depth > MAX_DEPTH || out.length() >= MAX_FILES) return
                val entries = list(activity, url)
                for (i in 0 until entries.length()) {
                    val e = entries.getJSONObject(i)
                    val name = e.getString("name")
                    if (name.startsWith(".") || name.startsWith("@") || name.startsWith("#")) continue
                    if (e.getBoolean("dir")) {
                        try { walk(e.getString("url"), depth + 1) } catch (_: Exception) { }
                    } else if (wanted(name)) {
                        out.put(JSONObject().put("path", withoutAuth(e.getString("url"))).put("size", 0).put("modified", 0))
                    }
                    if (out.length() >= MAX_FILES) return
                }
            }
            walk(location, 0)
            return out
        }
        val root = File(location.removePrefix("file://"))
        if (!root.isDirectory) throw IllegalStateException(Text.t("No se encuentra la carpeta."))
        if (!root.canRead()) throw IllegalStateException(Text.t("Umbra no tiene permiso para leer esta carpeta."))
        allowedRoots.add(root.canonicalPath)
        fun walk(dir: File, depth: Int) {
            if (depth > MAX_DEPTH || out.length() >= MAX_FILES) return
            for (f in dir.listFiles() ?: return) {
                if (f.name.startsWith(".")) continue
                if (f.isDirectory) walk(f, depth + 1)
                else if (wanted(f.name)) out.put(JSONObject().put("path", f.path).put("size", f.length()).put("modified", f.lastModified()))
                if (out.length() >= MAX_FILES) return
            }
        }
        walk(root, 0)
        return out
    }

    /** Folders scanned in this session, whose pictures the page may show (/local/file?p=…). */
    val allowedRoots: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())
}
