package io.github.nogui23.umbra

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A small log in the app's private folder (app.log), like the Windows version; never more than ~1 MB. */
object AppLog {
    private var file: File? = null
    private val format = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT)

    fun init(context: Context) {
        file = File(context.filesDir, "app.log")
    }

    @Synchronized
    fun write(tag: String, message: String) {
        Log.i("Umbra", "[$tag] $message")
        val f = file ?: return
        try {
            if (f.length() > 512 * 1024) {
                val old = File(f.parentFile, "app.old.log")
                old.delete()
                f.renameTo(old)
            }
            f.appendText("${format.format(Date())} [$tag] $message\n")
        } catch (_: Exception) {
            // Logging must never break the app.
        }
    }

    fun text(): String = try {
        val f = file
        if (f == null || !f.exists()) "" else f.readText().takeLast(64 * 1024)
    } catch (_: Exception) { "" }
}
