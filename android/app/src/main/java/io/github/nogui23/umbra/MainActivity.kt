package io.github.nogui23.umbra

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import org.videolan.libvlc.util.VLCVideoLayout

/**
 * The whole interface is the web app of the Samsung TV version (assets/www), shown in a WebView with a transparent
 * background. The video is drawn by VLC in a layer underneath, so the controls of the player float over it, as with
 * AVPlay on the TV. Remote keys that the WebView does not get by itself (Back, Menu, media keys) are forwarded.
 */
class MainActivity : AppCompatActivity() {

    lateinit var web: WebView
        private set
    lateinit var player: VlcPlayer
        private set
    private lateinit var bridge: Bridge
    private var pageReady = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        AppLog.init(this)
        AppLog.write("app", "Umbra ${BuildConfig.VERSION_NAME} · Android ${android.os.Build.VERSION.SDK_INT} · ${android.os.Build.MODEL}")
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        hideSystemBars()

        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val video = VLCVideoLayout(this)
        root.addView(video, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        player = VlcPlayer(this, video)

        web = WebView(this)
        web.setBackgroundColor(Color.TRANSPARENT)
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        // The on-screen keyboard: the window does not shrink (the interface keeps its 1920×1080 layout), so the page
        // is told which part of the screen the keyboard covers and lifts the text box above it.
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) reportKeyboard(insets.getInsets(android.view.WindowInsets.Type.ime()).bottom)
            else reportKeyboard(null)
            reportSafeArea(insets)
            v.onApplyWindowInsets(insets)
        }
        root.viewTreeObserver.addOnGlobalLayoutListener {
            reportKeyboard(null)
            // Fire OS 5 (Android 5.1) has no rootWindowInsets: it only gets the insets of the listener above.
            if (Build.VERSION.SDK_INT >= 23) reportSafeArea(root.rootWindowInsets)
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            loadsImagesAutomatically = true
            // Posters and logos of IPTV providers are very often plain http.
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            textZoom = 100
            userAgentString = "$userAgentString Umbra/${BuildConfig.VERSION_NAME}"
        }

        // https://appassets.androidplatform.net/www/x → assets/www/x (the handler strips the prefix it is given).
        val assetFiles = WebViewAssetLoader.AssetsPathHandler(this)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/www/") { path -> assetFiles.handle("www/$path") }
            .build()
        val proxy = HttpProxy(this)
        val files = LocalFiles(this)

        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.host == HOST) {
                    when (url.path) {
                        "/proxy" -> return proxy.handle(url)
                    }
                    if (url.path?.startsWith("/local/") == true) return files.serve(url)
                }
                return assets.shouldInterceptRequest(url)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != HOST

        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                AppLog.write("js", "${m.message()} (${m.sourceId().substringAfterLast('/')}:${m.lineNumber()})")
                return true
            }
        }

        bridge = Bridge(this)
        web.addJavascriptInterface(bridge, "UmbraNative")
        web.loadUrl("https://$HOST/www/index.html")
        web.requestFocus()
        player.warmUp()
        Downloads.start(this)
    }

    /** The page has started (U.app.start): from now on it gets remote keys and lifecycle events. */
    fun onPageReady() {
        pageReady = true
    }

    // ----- Storage permission (USB drives and the Download folder on Fire OS 5–7) -----

    /** Android 11+ reads files of other apps (a .zip copied from Windows…) only with "All files access". */
    private val allFilesAccess get() = Build.VERSION.SDK_INT >= 30

    private var askingAllFiles = false

    fun needsStoragePermission(): Boolean = when {
        allFilesAccess -> !Environment.isExternalStorageManager()
        Build.VERSION.SDK_INT >= 23 -> checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        else -> false
    }

    /**
     * Asks for the storage permission; the answer comes as a 'permission' event { storage, manual }. manual: the
     * device has no screen to grant "All files access" (some Fire TV), so it has to be granted with ADB.
     */
    fun askStoragePermission() {
        if (Build.VERSION.SDK_INT < 23) return
        if (allFilesAccess) {
            val pkg = Uri.parse("package:$packageName")
            val intents = listOf(
                Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, pkg),
                Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION),
            )
            for (intent in intents) {
                try {
                    startActivity(intent)
                    askingAllFiles = true
                    return
                } catch (_: Exception) {
                    // Not on this device: try the next one.
                }
            }
            // At least the photos and videos (Android 11–12), with the usual dialog.
            if (Build.VERSION.SDK_INT <= 32 && checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), 7)
            } else {
                emit("permission", JSONObject().put("storage", false).put("manual", true))
            }
            return
        }
        val wanted = mutableListOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        if (Build.VERSION.SDK_INT <= 28) wanted.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        requestPermissions(wanted.toTypedArray(), 7)
    }

    /** Android 11–12 without "All files access": photos and videos (folders and USB drives) need the usual permission. */
    fun needsMediaPermission(): Boolean =
        Build.VERSION.SDK_INT in 30..32 && checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED

    fun askMediaPermission() {
        if (needsMediaPermission()) requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), 8)
        else emit("permission", JSONObject().put("storage", !needsStoragePermission()).put("media", true))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val granted = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
        if (requestCode == 8) {
            emit("permission", JSONObject().put("storage", !needsStoragePermission()).put("media", true))
            return
        }
        emit("permission", JSONObject().put("storage", granted && !needsStoragePermission()).put("manual", allFilesAccess))
    }

    private fun hideSystemBars() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    // ----- Remote control -----

    /**
     * Arrows, OK and digits reach the page as normal key events. The rest is sent by name, because the WebView either
     * does not deliver them (Back, Menu) or gives them codes that change between Android versions (media keys).
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val name = when (event.keyCode) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE -> "back"
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_SETTINGS -> "menu"
            KeyEvent.KEYCODE_INFO, KeyEvent.KEYCODE_GUIDE -> "info"
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> "playpause"
            KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
            KeyEvent.KEYCODE_MEDIA_PAUSE -> "pause"
            KeyEvent.KEYCODE_MEDIA_STOP -> "stop"
            KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD -> "rewind"
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD -> "forward"
            KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> "chup"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS, KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> "chdown"
            KeyEvent.KEYCODE_PROG_RED -> "red"
            KeyEvent.KEYCODE_PROG_GREEN -> "green"
            KeyEvent.KEYCODE_PROG_YELLOW -> "yellow"
            KeyEvent.KEYCODE_PROG_BLUE -> "blue"
            KeyEvent.KEYCODE_CAPTIONS -> "blue"
            KeyEvent.KEYCODE_TV_INPUT, KeyEvent.KEYCODE_LAST_CHANNEL -> "chlist"
            else -> null
        }
        if (name == null || !pageReady) return super.dispatchKeyEvent(event)
        // While the on-screen keyboard is open, Back belongs to it.
        if (name == "back" && imeVisible() && event.action == KeyEvent.ACTION_DOWN) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_DOWN || event.action == KeyEvent.ACTION_UP) {
            val down = event.action == KeyEvent.ACTION_DOWN
            emit("key", JSONObject().put("name", name).put("down", down).put("repeat", event.repeatCount > 0))
        }
        return true
    }

    private var keyboardFraction = -1f

    /** Sends the 'ime' event { fraction } (0 when closed) when the part of the screen under the keyboard changes. */
    private fun reportKeyboard(fromInsets: Int?) {
        val root = web.parent as? View ?: return
        val full = root.height
        if (full <= 0) return
        var covered = fromInsets ?: 0
        if (covered == 0 && Build.VERSION.SDK_INT >= 30) {
            covered = root.rootWindowInsets?.getInsets(android.view.WindowInsets.Type.ime())?.bottom ?: 0
        }
        if (covered == 0) {
            // Older Android: what is left of the window above the keyboard.
            val visible = android.graphics.Rect()
            root.getWindowVisibleDisplayFrame(visible)
            val at = IntArray(2)
            root.getLocationOnScreen(at)
            covered = (at[1] + full - visible.bottom).coerceAtLeast(0)
        }
        val fraction = if (covered > full * 0.12f) covered.toFloat() / full else 0f
        if (fraction == keyboardFraction) return
        keyboardFraction = fraction
        imeShown = fraction > 0f
        if (pageReady) emit("ime", JSONObject().put("fraction", fraction.toDouble()))
    }

    /**
     * Size of the WebView and the part of it hidden by the system bars or the camera cutout, in screen pixels:
     * { width, height, left, top, right, bottom }. Phones draw the app under the cutout or behind a navigation bar
     * that did not hide (Xiaomi, among others), and the page cannot tell; it fits the interface inside. The keyboard
     * does not count (see reportKeyboard). TV and tablets: usually all 0.
     */
    @Volatile
    var safeArea: String = "{}"
        private set

    private fun reportSafeArea(insets: android.view.WindowInsets?) {
        val w = web.width
        val h = web.height
        if (w <= 0 || h <= 0) return
        var l = 0; var t = 0; var r = 0; var b = 0
        if (insets != null) {
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout())
                l = bars.left; t = bars.top; r = bars.right; b = bars.bottom
            } else {
                @Suppress("DEPRECATION")
                run { l = insets.systemWindowInsetLeft; t = insets.systemWindowInsetTop; r = insets.systemWindowInsetRight; b = insets.systemWindowInsetBottom }
                // Before Android 11 a keyboard can be counted in the bottom inset: it is handled apart.
                if (imeShown) b = 0
                if (Build.VERSION.SDK_INT >= 28) insets.displayCutout?.let { c ->
                    l = maxOf(l, c.safeInsetLeft); t = maxOf(t, c.safeInsetTop); r = maxOf(r, c.safeInsetRight); b = maxOf(b, c.safeInsetBottom)
                }
            }
        }
        // Nothing sensible covers more than a third of a side.
        l = l.coerceIn(0, w / 3); r = r.coerceIn(0, w / 3); t = t.coerceIn(0, h / 3); b = b.coerceIn(0, h / 3)
        val json = JSONObject().put("width", w).put("height", h).put("left", l).put("top", t).put("right", r).put("bottom", b).toString()
        if (json == safeArea) return
        safeArea = json
        AppLog.write("app", "Zona visible $json")
        emit("safearea", JSONObject(json))
    }

    private fun imeVisible(): Boolean {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        return imm.isAcceptingText && imeShown
    }

    @Volatile
    var imeShown = false

    /**
     * Opens the keyboard for the text box just focused in the page. The WebView usually opens it by itself; asking
     * again while it is opening restarts the input and the text box loses the focus, so it is only asked when the
     * keyboard is still closed a moment later (some TV keyboards do not open on their own).
     */
    fun showKeyboard() = runOnUiThread {
        if (!web.hasFocus()) web.requestFocus()
        imeShown = true
        web.postDelayed({
            if (keyboardFraction <= 0f && !keyboardOpenNow()) {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.showSoftInput(web, 0)
            }
        }, 350)
    }

    private fun keyboardOpenNow(): Boolean =
        Build.VERSION.SDK_INT >= 30 && web.rootWindowInsets?.isVisible(android.view.WindowInsets.Type.ime()) == true

    fun hideKeyboard() = runOnUiThread {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.hideSoftInputFromWindow(web.windowToken, 0)
        imeShown = false
    }

    // ----- Native → page -----

    /** Calls U.native.emit(name, data) in the page. Safe from any thread. */
    fun emit(name: String, data: Any?) {
        val payload = when (data) {
            null -> "null"
            is JSONObject, is org.json.JSONArray -> data.toString()
            is Number, is Boolean -> data.toString()
            else -> JSONObject.quote(data.toString())
        }
        val js = "window.U&&U.native&&U.native.emit(${JSONObject.quote(name)},$payload)"
        if (Thread.currentThread() == mainLooper.thread) web.evaluateJavascript(js, null)
        else runOnUiThread { web.evaluateJavascript(js, null) }
    }

    fun keepScreenOn(on: Boolean) = runOnUiThread {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    // ----- Lifecycle -----

    @Volatile
    var isForeground = false
        private set

    override fun onResume() {
        super.onResume()
        isForeground = true
        web.onResume()
        if (askingAllFiles) {
            askingAllFiles = false
            emit("permission", JSONObject().put("storage", !needsStoragePermission()))
        }
        if (pageReady) emit("visibility", JSONObject().put("hidden", false))
    }

    override fun onPause() {
        isForeground = false
        // The page saves the resume point and stops the video; the decoder is freed for other apps.
        if (pageReady) emit("visibility", JSONObject().put("hidden", true))
        player.stop()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        web.onPause()
    }

    override fun onDestroy() {
        player.release()
        web.destroy()
        if (instance === this) instance = null
        super.onDestroy()
    }

    // ----- Self-update (Android 12+, see Bridge.installSession) -----

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_INSTALL_STATUS) installStatus(intent)
    }

    private fun installStatus(intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            // Android still wants the user to confirm (for example, when installing unknown apps is not allowed).
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                AppLog.write("update", "Android pide confirmar la actualización")
                if (confirm != null) try { startActivity(confirm) } catch (e: Exception) { AppLog.write("update", "No se pudo pedir confirmación: $e") }
            }
            PackageInstaller.STATUS_SUCCESS -> AppLog.write("update", "Actualización instalada")
            // Cancelled in the confirmation of the system, or a Play Protect warning closed without installing.
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
                AppLog.write("update", "Android canceló la instalación de la actualización" + (if (message.isNotEmpty()) ": $message" else ""))
                emit("update", JSONObject().put("state", "cancelled").put("error", message))
            }
            else -> {
                val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "$status"
                AppLog.write("update", "No se pudo instalar la actualización: $message")
                emit("update", JSONObject().put("state", "error").put("error", Text.t("Android no dejó instalar la actualización: {0}", message)))
            }
        }
    }

    companion object {
        const val HOST = "appassets.androidplatform.net"
        const val ACTION_INSTALL_STATUS = "io.github.nogui23.umbra.INSTALL_STATUS"

        @Volatile
        var instance: MainActivity? = null
    }
}
