package ch.profalux.volet

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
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
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    companion object {
        const val ALERT_CHANNEL_ID = "volet_alerts"
        private const val REQ_POST_NOTIFICATIONS = 1001
        private val notifIdCounter = AtomicInteger(100)
    }

    private lateinit var webView: WebView

    private fun ensureAlertNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                ALERT_CHANNEL_ID,
                "Alertes Volet Profalux",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alertes pluie, fenêtres VELUX ouvertes et coupures"
                enableVibration(true)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_POST_NOTIFICATIONS
                )
            }
        }
    }

    private fun showNativeNotification(title: String, message: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val contentIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags)

        val safeTitle = title.ifBlank { "Volet Profalux" }
        val builder = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(safeTitle)
            .setContentText(message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(contentIntent)

        try {
            NotificationManagerCompat.from(this)
                .notify(notifIdCounter.incrementAndGet(), builder.build())
        } catch (_: SecurityException) {
            // Permission refusée par l'utilisateur
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        ensureAlertNotificationChannel()
        requestNotificationPermissionIfNeeded()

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

            @JavascriptInterface
            fun notify(title: String, message: String) {
                runOnUiThread {
                    showNativeNotification(title, message)
                }
            }

            @JavascriptInterface
            fun installApkUpdate(urlStr: String) {
                thread(start = true) {
                    try {
                        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 8000
                            readTimeout = 20000
                        }
                        if (conn.responseCode !in 200..299) {
                            throw Exception("HTTP ${conn.responseCode}")
                        }
                        val outFile = File(cacheDir, "VoletProfalux-update.apk")
                        conn.inputStream.use { input ->
                            outFile.outputStream().use { output -> input.copyTo(output) }
                        }
                        conn.disconnect()
                        val uri = FileProvider.getUriForFile(
                            this@MainActivity,
                            "${packageName}.fileprovider",
                            outFile
                        )
                        val intent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        runOnUiThread {
                            startActivity(intent)
                        }
                    } catch (e: Exception) {
                        val msg = JSONObject.quote(e.message ?: "Erreur téléchargement APK")
                        webView.post {
                            webView.evaluateJavascript(
                                "window.__onApkUpdateError && window.__onApkUpdateError($msg);",
                                null
                            )
                        }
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
