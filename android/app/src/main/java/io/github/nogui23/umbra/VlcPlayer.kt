package io.github.nogui23.umbra

import android.net.Uri
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.interfaces.IMedia
import org.videolan.libvlc.util.VLCVideoLayout
import java.io.File

/**
 * VLC under the page. Port of the AVPlay engine of the TV version: the page calls load / play / pause / seek…
 * through the bridge, and gets the events (playing, buffering, time, ended, error) back as U.native.emit('player').
 * Every call runs on the main thread; getters read values kept from the events, so they never block.
 */
class VlcPlayer(private val activity: MainActivity, private val layout: VLCVideoLayout) {

    private val main = Handler(Looper.getMainLooper())
    val libVlc: LibVLC get() = lib
    private val lib: LibVLC by lazy {
        LibVLC(activity, arrayListOf(
            "--no-video-title-show", "--no-osd", "--no-snapshot-preview", "--no-stats",
            "--audio-time-stretch", "--avcodec-skiploopfilter=1", "--http-reconnect",
        ))
    }
    private var mp: MediaPlayer? = null
    private var attached = false

    /** Increases with every load, so events of a video that was replaced are ignored by the page. */
    @Volatile var gen = 0
        private set
    @Volatile var time = 0L
        private set
    @Volatile var length = 0L
        private set
    @Volatile var playing = false
        private set
    private var scale = MediaPlayer.ScaleType.SURFACE_FILL
    private var rate = 1f
    private var volume = 100

    /** The player is created when the app starts, so the first video opens sooner (as in Windows 1.2). */
    fun warmUp() = main.post { ensure() }

    private fun ensure(): MediaPlayer {
        mp?.let { return it }
        val p = MediaPlayer(lib)
        p.setEventListener { e -> onEvent(e) }
        mp = p
        return p
    }

    private fun attach(p: MediaPlayer) {
        if (attached) return
        p.attachViews(layout, null, true, false)
        attached = true
        applyAspect()
    }

    fun load(url: String, startMs: Long, userAgent: String, networkCachingMs: Int, g: Int) = main.post {
        val p = ensure()
        gen = g
        time = 0
        length = 0
        playing = false
        try { p.stop() } catch (_: Throwable) { }
        attach(p)
        val media = if (url.startsWith("/") || url.startsWith("file:")) {
            Media(lib, Uri.fromFile(File(url.removePrefix("file://"))))
        } else {
            Media(lib, Uri.parse(url))
        }
        media.setHWDecoderEnabled(true, false)
        media.addOption(":network-caching=${networkCachingMs.coerceIn(300, 20000)}")
        media.addOption(":http-user-agent=$userAgent")
        media.addOption(":http-reconnect")
        if (startMs > 5000) media.addOption(":start-time=${"%.1f".format(java.util.Locale.ROOT, startMs / 1000.0)}")
        p.media = media
        media.release()
        p.volume = volume
        p.play()
        activity.keepScreenOn(true)
    }

    private fun send(event: String, a: Any? = null, b: Any? = null) {
        val o = JSONObject().put("event", event).put("gen", gen)
        if (a != null) o.put("a", a)
        if (b != null) o.put("b", b)
        activity.emit("player", o)
    }

    private fun onEvent(e: MediaPlayer.Event) {
        val p = mp ?: return
        when (e.type) {
            MediaPlayer.Event.Opening -> send("buffering", 0)
            MediaPlayer.Event.Buffering -> {
                val pct = e.buffering
                send("buffering", pct)
            }
            MediaPlayer.Event.Playing -> {
                playing = true
                if (rate != 1f) p.rate = rate
                p.volume = volume
                length = p.length.coerceAtLeast(0)
                applyAspect()
                send("playing")
            }
            MediaPlayer.Event.Paused -> { playing = false; send("paused") }
            MediaPlayer.Event.TimeChanged -> {
                time = e.timeChanged
                send("time", time)
            }
            MediaPlayer.Event.LengthChanged -> { length = e.lengthChanged }
            MediaPlayer.Event.EndReached -> { playing = false; activity.keepScreenOn(false); send("ended") }
            MediaPlayer.Event.EncounteredError -> { playing = false; send("error", "VLC_ERROR") }
            MediaPlayer.Event.ESAdded, MediaPlayer.Event.ESSelected -> send("tracks")
            MediaPlayer.Event.Vout -> send("vout", e.voutCount)
        }
    }

    fun play() = main.post { mp?.play() }
    fun pause() = main.post { mp?.pause() }

    fun stop() = main.post {
        gen = -1
        playing = false
        mp?.let {
            try { it.stop() } catch (_: Throwable) { }
            if (attached) { it.detachViews(); attached = false }
        }
        activity.keepScreenOn(false)
    }

    fun seek(ms: Long) = main.post {
        val p = mp ?: return@post
        if (p.isSeekable) p.time = ms.coerceAtLeast(0) else send("error", "NOT_SEEKABLE")
        time = ms
        send("seeked", ms)
    }

    /** Same formats as Windows: 0 Automático, 1 16:9, 2 4:3, 3 21:9, 4 Ajustar a la pantalla (fills it). */
    fun setAspect(i: Int) = main.post {
        aspect = i
        applyAspect()
    }

    private var aspect = 0

    private fun applyAspect() {
        val p = mp ?: return
        scale = if (aspect == 4) MediaPlayer.ScaleType.SURFACE_FILL else MediaPlayer.ScaleType.SURFACE_BEST_FIT
        p.videoScale = scale
        p.aspectRatio = when (aspect) { 1 -> "16:9"; 2 -> "4:3"; 3 -> "21:9"; else -> null }
    }

    fun setRate(r: Float) = main.post {
        rate = r.coerceIn(0.25f, 4f)
        mp?.rate = rate
    }

    fun setVolume(v: Int) = main.post {
        volume = v.coerceIn(0, 200)
        mp?.volume = volume
    }

    /** type: AUDIO | TEXT → [{ index, label, current, lang }] */
    fun tracks(type: String): String {
        val out = JSONArray()
        val p = mp ?: return out.toString()
        val text = type == "TEXT"
        val list = (if (text) p.spuTracks else p.audioTracks) ?: return out.toString()
        val current = if (text) p.spuTrack else p.audioTrack
        // Language codes, from the media's own description of its streams.
        val langs = HashMap<Int, String>()
        val codecs = HashMap<Int, String>()
        val channels = HashMap<Int, Int>()
        try {
            p.media?.let { m ->
                for (i in 0 until m.trackCount) {
                    val t = m.getTrack(i) ?: continue
                    t.language?.let { langs[t.id] = it }
                    t.codec?.let { codecs[t.id] = it }
                    if (t is IMedia.AudioTrack) channels[t.id] = t.channels
                }
            }
        } catch (_: Throwable) { }
        for (d in list) {
            if (d.id < 0) continue   // «Disable», offered by the page itself
            out.put(JSONObject()
                .put("index", d.id)
                .put("label", d.name ?: "")
                .put("lang", langs[d.id] ?: "")
                .put("codec", codecs[d.id] ?: "")
                .put("channels", channels[d.id] ?: 0)
                .put("current", d.id == current))
        }
        return out.toString()
    }

    fun selectTrack(type: String, id: Int) = main.post {
        val p = mp ?: return@post
        if (type == "TEXT") p.spuTrack = id else p.audioTrack = id
    }

    fun release() {
        try {
            mp?.let { if (attached) it.detachViews(); it.release() }
            mp = null
            lib.release()
        } catch (_: Throwable) { }
    }
}
