package ch.profalux.volet

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            settings.setGeolocationEnabled(true)

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    callback?.invoke(origin, true, false)
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
            }
        }

        setContentView(webView)
        webView.addJavascriptInterface(object {
            @JavascriptInterface
            fun post4g(reqId: Int, urlStr: String, body: String) {
                thread(start = true) {
                    var ok = false
                    var code = -1
                    var errMsg = ""
                    try {
                        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                            requestMethod = "POST"
                            connectTimeout = 5000
                            readTimeout = 5000
                            doOutput = true
                            setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                            setRequestProperty("User-Agent", "VoletProfalux-Android/1.0")
                        }
                        conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                        code = conn.responseCode
                        ok = code in 200..299
                        if (!ok) {
                            errMsg = "HTTP $code"
                        }
                        conn.disconnect()
                    } catch (e: Exception) {
                        errMsg = e.message ?: e.javaClass.simpleName
                    }
                    val jsErr = JSONObject.quote(errMsg)
                    webView.post {
                        webView.evaluateJavascript(
                            "window.__onAndroidRelayResult && window.__onAndroidRelayResult($reqId, $ok, $code, $jsErr);",
                            null
                        )
                    }
                }
            }

            @JavascriptInterface
            fun get4g(reqId: Int, urlStr: String) {
                thread(start = true) {
                    var ok = false
                    var code = -1
                    var bodyOut = ""
                    try {
                        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 5000
                            readTimeout = 5000
                            setRequestProperty("User-Agent", "VoletProfalux-Android/1.0")
                        }
                        code = conn.responseCode
                        ok = code in 200..299
                        if (ok) {
                            bodyOut = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                        }
                        conn.disconnect()
                    } catch (_: Exception) {
                        ok = false
                    }
                    val jsBody = JSONObject.quote(bodyOut)
                    webView.post {
                        webView.evaluateJavascript(
                            "window.__onAndroidGetResult && window.__onAndroidGetResult($reqId, $ok, $code, $jsBody);",
                            null
                        )
                    }
                }
            }
        }, "AndroidRelay")
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })
    }
}
