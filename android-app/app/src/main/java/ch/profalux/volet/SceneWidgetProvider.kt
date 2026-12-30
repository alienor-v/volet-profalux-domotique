package ch.profalux.volet

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import android.widget.Toast
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class SceneWidgetProvider : AppWidgetProvider() {

    companion object {
        const val ACTION_SCENE_NUIT = "ch.profalux.volet.ACTION_SCENE_NUIT"
        const val ACTION_SCENE_CINE = "ch.profalux.volet.ACTION_SCENE_CINE"
        const val ACTION_SCENE_DEPART = "ch.profalux.volet.ACTION_SCENE_DEPART"
        const val ACTION_SCENE_SDB = "ch.profalux.volet.ACTION_SCENE_SDB"

        private const val NTFY_URL = "https://ntfy.sh/YOUR_CLOUD_RELAY_TOPIC"
        private const val RELAY_KEY = "YOUR_CLOUD_RELAY_SECRET"
        private const val OPENPROFALUX_HOST = "http://192.168.1.50"
        private const val WIDGET_PREFS = "volet_widget_prefs"
        private const val KEY_TOWEL_HEATER_ADDR = "towel_heater_addr"
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        when (action) {
            ACTION_SCENE_NUIT -> dispatchPayloads(
                context,
                listOf(
                    payload("esp32") { put("action", "close") },
                    payload("openprofalux") {
                        put("id", "Cuisine")
                        put("cmd", "down")
                        put("host", OPENPROFALUX_HOST)
                    },
                    payload("openprofalux") {
                        put("id", "AncienBureau")
                        put("cmd", "down")
                        put("host", OPENPROFALUX_HOST)
                    },
                    payload("openprofalux") {
                        put("id", "PieceDuFond")
                        put("cmd", "down")
                        put("host", OPENPROFALUX_HOST)
                    },
                    payload("velux") { put("action", "close_all") }
                ),
                "Scène Bonne nuit envoyée ✓"
            )

            ACTION_SCENE_CINE -> dispatchPayloads(
                context,
                listOf(
                    payload("esp32") { put("action", "close") },
                    payload("openprofalux") {
                        put("id", "Cuisine")
                        put("cmd", "down")
                        put("host", OPENPROFALUX_HOST)
                    }
                ),
                "Scène Ciné envoyée ✓"
            )

            ACTION_SCENE_DEPART -> dispatchPayloads(
                context,
                listOf(
                    payload("velux") { put("action", "close_windows") }
                ),
                "Scène Départ envoyée ✓"
            )

            ACTION_SCENE_SDB -> handleSdbBoost(context)
        }
    }

    private fun handleSdbBoost(context: Context) {
        val prefs = context.getSharedPreferences(WIDGET_PREFS, Context.MODE_PRIVATE)
        val addr = prefs.getString(KEY_TOWEL_HEATER_ADDR, "")?.trim().orEmpty()
        if (addr.isEmpty()) {
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("scene", "sdb_30m")
            }
            context.startActivity(launchIntent)
            showToast(context, "Ouverture appli pour SDB 30m")
            return
        }

        dispatchPayloads(
            context,
            listOf(
                payload("heater") {
                    put("addr", addr)
                    put("endpoint", 1)
                    put("mode", "comfort")
                    put("boostMinutes", 30)
                }
            ),
            "Boost SDB 30m envoyé ✓"
        )
    }

    private fun payload(target: String, block: JSONObject.() -> Unit): String {
        return JSONObject().apply {
            put("key", RELAY_KEY)
            put("target", target)
            block()
        }.toString()
    }

    private fun dispatchPayloads(context: Context, bodies: List<String>, successToast: String) {
        val pendingResult = goAsync()
        val appContext = context.applicationContext
        thread(start = true) {
            var sent = 0
            try {
                for ((index, body) in bodies.withIndex()) {
                    if (postNtfy(body)) {
                        sent++
                    }
                    if (index < bodies.lastIndex) {
                        Thread.sleep(150)
                    }
                }
                val msg = if (sent > 0) successToast else "Erreur réseau : commande non envoyée"
                showToast(appContext, msg)
            } catch (_: Exception) {
                showToast(appContext, "Erreur réseau : commande non envoyée")
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun postNtfy(body: String): Boolean {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(NTFY_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 5000
                readTimeout = 5000
                doOutput = true
                setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                setRequestProperty("User-Agent", "VoletProfalux-Widget/1.0")
            }
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            conn.responseCode in 200..299
        } catch (_: Exception) {
            false
        } finally {
            conn?.disconnect()
        }
    }

    private fun showToast(context: Context, text: String) {
        Handler(Looper.getMainLooper()).post {
            Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
        }
    }

    private fun updateWidget(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int
    ) {
        val views = RemoteViews(context.packageName, R.layout.widget_scenes)
        views.setOnClickPendingIntent(R.id.btn_scene_nuit, scenePendingIntent(context, ACTION_SCENE_NUIT, 1))
        views.setOnClickPendingIntent(R.id.btn_scene_cine, scenePendingIntent(context, ACTION_SCENE_CINE, 2))
        views.setOnClickPendingIntent(R.id.btn_scene_depart, scenePendingIntent(context, ACTION_SCENE_DEPART, 3))
        views.setOnClickPendingIntent(R.id.btn_scene_sdb, scenePendingIntent(context, ACTION_SCENE_SDB, 4))
        appWidgetManager.updateAppWidget(appWidgetId, views)
    }

    private fun scenePendingIntent(context: Context, action: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, SceneWidgetProvider::class.java).apply {
            this.action = action
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(context, reqCode, intent, flags)
    }
}
