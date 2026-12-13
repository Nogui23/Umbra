package io.github.nogui23.umbra

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.WebResourceResponse
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import javax.net.ssl.SSLException

/**
 * Requests of the page to IPTV, Plex and Jellyfin servers: /proxy?u=<url>&m=<method>&h=<headers json>&b=<base64 body>.
 * The page and the proxy share the same origin, so no server needs CORS (on the TV, config.xml allowed every origin).
 * The answer is streamed to the page as it arrives, so big M3U lists and XMLTV guides do not sit in memory twice;
 * a gzip file (guide.xml.gz) is unpacked on the way.
 */
class HttpProxy(context: Context) {

    private val client: OkHttpClient = Http.client(context)

    fun handle(url: Uri): WebResourceResponse {
        val target = url.getQueryParameter("u") ?: return error(400, "Bad Request", "missing url")
        val method = (url.getQueryParameter("m") ?: "GET").uppercase()
        val timeout = (url.getQueryParameter("t")?.toLongOrNull() ?: 30000L).coerceIn(3000L, 600000L)
        return try {
            val builder = Request.Builder().url(target)
            url.getQueryParameter("h")?.let { h ->
                val o = JSONObject(h)
                for (k in o.keys()) builder.header(k, o.getString(k))
            }
            if (url.getQueryParameter("ua") != null) builder.header("User-Agent", url.getQueryParameter("ua")!!)
            val body = url.getQueryParameter("b")?.let { Base64.decode(it, Base64.URL_SAFE or Base64.NO_WRAP) }
            if (method == "GET") builder.get()
            else builder.method(method, (body ?: ByteArray(0)).toRequestBody(url.getQueryParameter("ct")?.toMediaTypeOrNull()))

            val call = client.newBuilder().callTimeout(timeout, TimeUnit.MILLISECONDS).build().newCall(builder.build())
            val response = call.execute()
            val type = response.body?.contentType()
            val mime = type?.let { "${it.type}/${it.subtype}" } ?: "text/plain"
            val charset = type?.charset()?.name() ?: "utf-8"
            val stream = unpack(response.body?.byteStream() ?: ByteArrayInputStream(ByteArray(0)))
            val headers = hashMapOf(
                "Cache-Control" to "no-store",
                "X-Umbra-Url" to response.request.url.toString(),
            )
            response.header("Content-Length")?.let { if (response.header("Content-Encoding") == null) headers["X-Umbra-Length"] = it }
            WebResourceResponse(mime, charset, response.code, reason(response.code, response.message), headers, stream)
        } catch (e: SocketTimeoutException) {
            error(504, "Gateway Timeout", "timeout")
        } catch (e: java.io.InterruptedIOException) {
            error(504, "Gateway Timeout", "timeout")
        } catch (e: UnknownHostException) {
            error(502, "Bad Gateway", "dns")
        } catch (e: SSLException) {
            error(502, "Bad Gateway", "ssl")
        } catch (e: IllegalArgumentException) {
            error(400, "Bad Request", "url")
        } catch (e: Exception) {
            AppLog.write("proxy", "$method $target: $e")
            error(502, "Bad Gateway", "network")
        }
    }

    private fun reason(code: Int, message: String): String =
        message.ifBlank { if (code in 200..299) "OK" else "HTTP $code" }

    /** Sees through gzip files that the server sends as they are (.xml.gz guides), whatever their headers say. */
    private fun unpack(input: InputStream): InputStream {
        val buffered = BufferedInputStream(input, 64 * 1024)
        buffered.mark(4)
        val b1 = buffered.read()
        val b2 = buffered.read()
        buffered.reset()
        return if (b1 == 0x1f && b2 == 0x8b) GZIPInputStream(buffered, 64 * 1024) else buffered
    }

    private fun error(code: Int, reason: String, kind: String): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", code, reason,
            mapOf("X-Umbra-Error" to kind, "Cache-Control" to "no-store"), ByteArrayInputStream(kind.toByteArray()))
}

/** One HTTP client for the whole app (proxy, downloads, updates). Follows https → http redirects, unlike Java's. */
object Http {
    @Volatile private var shared: OkHttpClient? = null

    fun client(context: Context): OkHttpClient = shared ?: synchronized(this) {
        shared ?: OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .cache(null)
            .build().also { shared = it }
    }
}
