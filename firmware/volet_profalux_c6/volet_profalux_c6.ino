// ============================================================================
// Contrôleur Volet Roulant Profalux CalypsHOME Z300 / ZBL300 sur ESP32-C6
// ============================================================================
// Configuration Arduino IDE requise :
//   - Board            : ESP32C6 Dev Module (ou XIAO_ESP32C6)
//   - Zigbee mode      : Zigbee ZCZR (coordinator/router)
//   - Partition Scheme : Zigbee ZCZR 4MB with spiffs
//   - USB CDC On Boot  : Enabled (pour voir les logs sur le port USB natif)
//
// Identifiants Wi-Fi et carte : modifiez simplement config.h.
// ============================================================================

#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <time.h>
#include "esp_coexist.h"

#include "config.h"
#include "zigbee_profalux.h"
#include "cc1101_profalux.h"
#include "solar_scheduler.h"
#include "heater_scheduler.h"
#include "cloud_relay.h"
#include "web_api.h"

// ============================================================================
// INSTANCES PRINCIPALES
// ============================================================================
VoletConfig          voletCfg;
ZigbeeProfaluxBridge zigbeeBridge;
CC1101Profalux868    cc1101Bridge;
SolarScheduler       solarScheduler;
HeaterScheduler      heaterScheduler;
VoletWebApi          webApi;
CloudRelay4G         cloudRelay;

// ============================================================================
// GESTION WI-FI, MDNS & NTP SUISSE
// ============================================================================
static bool          g_wifiWasConnected = false;
static bool          g_mdnsStarted      = false;
static bool          g_ntpLogged        = false;
static unsigned long g_lastWifiRetryMs  = 0;
static char          g_activeSsid[64]   = WIFI_SSID;

static void startMdnsService() {
  if (g_mdnsStarted) {
    MDNS.end();
    g_mdnsStarted = false;
  }
  const char* host = voletCfg.hostname.length() > 0 ? voletCfg.hostname.c_str() : MDNS_HOSTNAME;
  if (MDNS.begin(host)) {
    MDNS.addService("http", "tcp", 80);
    g_mdnsStarted = true;
    voletLogf("info", "mDNS démarré : http://%s.local (IP : %s)",
              host, WiFi.localIP().toString().c_str());
  } else {
    voletLog("warn", "Échec du démarrage mDNS (accès direct par IP toujours fonctionnel).");
  }
}

static void connectWifiInitial() {
  WiFi.mode(WIFI_OFF);
  delay(150);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, true);
  delay(200);
  WiFi.setAutoReconnect(true);
  WiFi.setHostname(voletCfg.hostname.c_str());
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
      voletLogf("warn", "Wi-Fi déconnecté (reason=%d)", (int)info.wifi_sta_disconnected.reason);
    }
  });

  // Choisit automatiquement le meilleur réseau 2.4 GHz entre YOUR_WIFI_SSID et YOUR_WIFI_SSID_EXT
  int n = WiFi.scanNetworks(false, true);
  voletLogf("info", "Scan Wi-Fi : %d réseau(x) trouvé(s)", n);
  int bestRssi = -999;
  for (int i = 0; i < n; i++) {
    String s = WiFi.SSID(i);
    int rssi = WiFi.RSSI(i);
    if (i < 8) {
      voletLogf("info", "  [%d] \"%s\" (%d dBm, ch %d)", i, s.c_str(), rssi, WiFi.channel(i));
    }
    if (s == "YOUR_WIFI_SSID" || s == "YOUR_WIFI_SSID_EXT") {
      if (rssi > bestRssi) {
        bestRssi = rssi;
        strncpy(g_activeSsid, s.c_str(), sizeof(g_activeSsid) - 1);
        g_activeSsid[sizeof(g_activeSsid) - 1] = '\0';
      }
    }
  }
  WiFi.scanDelete();

  voletLogf("info", "Connexion au Wi-Fi \"%s\"...", g_activeSsid);
  WiFi.begin(g_activeSsid, WIFI_PASS);

  unsigned long startMs = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startMs) < 15000UL) {
    delay(250);
    setStatusLed(((millis() / 250UL) % 2) == 0, 40, 25, 0);
  }

  if (WiFi.status() == WL_CONNECTED) {
    g_wifiWasConnected = true;
    voletLogf("info", "Wi-Fi connecté ! IP=%s, RSSI=%d dBm",
              WiFi.localIP().toString().c_str(), WiFi.RSSI());
    startMdnsService();
    configTzTime(voletCfg.timezone.c_str(), NTP_SERVER_1, NTP_SERVER_2);
    voletLogf("info", "NTP suisse configuré (%s, TZ=%s).", NTP_SERVER_1, voletCfg.timezone.c_str());
  } else {
    g_wifiWasConnected = false;
    g_lastWifiRetryMs = millis();
    voletLog("warn", "Wi-Fi non connecté au démarrage (reconnexion automatique en arrière-plan).");
  }
}

static void handleWifiAndNtp() {
  bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !g_wifiWasConnected) {
    g_wifiWasConnected = true;
    voletLogf("info", "Wi-Fi reconnecté ! IP=%s, RSSI=%d dBm",
              WiFi.localIP().toString().c_str(), WiFi.RSSI());
    startMdnsService();
    configTzTime(voletCfg.timezone.c_str(), NTP_SERVER_1, NTP_SERVER_2);
  } else if (!connected && g_wifiWasConnected) {
    g_wifiWasConnected = false;
    g_lastWifiRetryMs = millis();
    voletLog("warn", "Connexion Wi-Fi perdue, reconnexion automatique en cours...");
  } else if (!connected && (millis() - g_lastWifiRetryMs) >= 15000UL) {
    g_lastWifiRetryMs = millis();
    voletLogf("warn", "Tentative de reconnexion Wi-Fi \"%s\"...", g_activeSsid);
    WiFi.disconnect();
    WiFi.begin(g_activeSsid, WIFI_PASS);
  }

  if (!g_ntpLogged && isNtpSynced()) {
    g_ntpLogged = true;
    time_t now = time(nullptr);
    struct tm tmInfo;
    localtime_r(&now, &tmInfo);
    voletLogf("info", "Horloge NTP synchronisée : %04d-%02d-%02d %02d:%02d:%02d",
              tmInfo.tm_year + 1900, tmInfo.tm_mon + 1, tmInfo.tm_mday,
              tmInfo.tm_hour, tmInfo.tm_min, tmInfo.tm_sec);
  }
}

// ============================================================================
// GESTION DU BOUTON PHYSIQUE BOOT (GPIO 9)
// - Appui court (< 5s) : bascule Ouvrir / Fermer (ou Stop si en mouvement)
// - Appui long  (>= 5s): ouvre le réseau Zigbee Permit Join pendant 120s
// ============================================================================
static bool          g_btnLastRaw         = HIGH;
static bool          g_btnStableState     = HIGH;
static unsigned long g_btnDebounceMs      = 0;
static unsigned long g_btnPressedAtMs     = 0;
static bool          g_btnLongHandled     = false;

static void handleBootButton() {
  unsigned long now = millis();
  bool raw = digitalRead(BOOT_BTN_PIN);

  if (raw != g_btnLastRaw) {
    g_btnDebounceMs = now;
    g_btnLastRaw = raw;
  }

  if ((now - g_btnDebounceMs) >= 40UL) {
    if (raw != g_btnStableState) {
      g_btnStableState = raw;

      if (g_btnStableState == LOW) {
        // Bouton enfoncé
        g_btnPressedAtMs = now;
        g_btnLongHandled = false;
      } else {
        // Bouton relâché
        unsigned long heldMs = now - g_btnPressedAtMs;
        if (!g_btnLongHandled && heldMs >= 40UL && heldMs < 5000UL) {
          voletLog("info", "Bouton BOOT (appui court) détecté.");
          if (zigbeeBridge.isMoving()) {
            zigbeeBridge.stop();
          } else if (zigbeeBridge.getPosition() >= 50) {
            zigbeeBridge.close();
          } else {
            zigbeeBridge.open();
          }
        }
      }
    }
  }

  // Détection de l'appui long 5 secondes sans attendre le relâchement
  if (g_btnStableState == LOW && !g_btnLongHandled && (now - g_btnPressedAtMs) >= 5000UL) {
    g_btnLongHandled = true;
    voletLog("info", "Bouton BOOT (appui long 5s) : ouverture appairage Zigbee 120s.");
    zigbeeBridge.openPermitJoin(120);
  }
}

// ============================================================================
// INDICATEUR LED D'ÉTAT (NON BLOQUANT)
// - Bleu clignotant rapide : mode appairage Zigbee actif (Permit Join)
// - Cyan pulsant           : volet en mouvement
// - Vert fixe doux         : Wi-Fi OK + Volet appairé
// - Ambre clignotant lent  : en attente Wi-Fi ou volet non appairé
// ============================================================================
static unsigned long g_lastLedUpdateMs = 0;

static void updateStatusLed() {
  unsigned long now = millis();
  if ((now - g_lastLedUpdateMs) < 120UL) return;
  g_lastLedUpdateMs = now;

  if (zigbeeBridge.isPermitJoinActive()) {
    bool blink = ((now / 200UL) % 2) == 0;
    setStatusLed(blink, 0, 20, 80);
  } else if (zigbeeBridge.isMoving()) {
    bool pulse = ((now / 400UL) % 2) == 0;
    setStatusLed(pulse, 0, 50, 50);
  } else if (WiFi.status() == WL_CONNECTED && zigbeeBridge.isPaired()) {
    setStatusLed(true, 0, 35, 10);
  } else {
    bool slowBlink = ((now / 1000UL) % 2) == 0;
    setStatusLed(slowBlink, 50, 25, 0);
  }
}

// ============================================================================
// EXÉCUTION DES HORAIRES SOLAIRES & PROGRAMMÉS
// ============================================================================
static unsigned long g_lastSchedPollMs = 0;

static void handleScheduledActions() {
  unsigned long now = millis();
  if ((now - g_lastSchedPollMs) < 1000UL) return;
  g_lastSchedPollMs = now;

  String act;
  int pos = 100;
  String ruleName;

  if (solarScheduler.checkAndGetDueAction(act, pos, ruleName)) {
    voletLogf("info", "Exécution automatique \"%s\" -> action=%s (pos=%d%%)",
              ruleName.c_str(), act.c_str(), pos);
    if (act == "open") {
      zigbeeBridge.open();
      delay(350);
      cc1101Bridge.sendAllEnrolled("up");
      delay(250);
      zigbeeBridge.open(); // Sécurité anti-perte radio Zigbee/Wi-Fi coex
    } else if (act == "close") {
      zigbeeBridge.close();
      delay(350);
      cc1101Bridge.sendAllEnrolled("down");
      delay(250);
      zigbeeBridge.close(); // Sécurité anti-perte radio Zigbee/Wi-Fi coex
    } else if (act == "position") {
      zigbeeBridge.setPosition(pos);
      delay(350);
      if (pos >= 75) cc1101Bridge.sendAllEnrolled("up");
      else if (pos <= 25) cc1101Bridge.sendAllEnrolled("down");
    } else {
      voletLogf("warn", "Action d'horaire inconnue ignorée : %s", act.c_str());
    }
  }
}

// ============================================================================
// SETUP & LOOP ARDUINO
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(400);

  initBoardHardware();

  Serial.println();
  Serial.println(F("============================================================"));
  Serial.printf("  %s v%s (%s)\n", DEVICE_NAME, FIRMWARE_VERSION, BOARD_NAME);
  Serial.println(F("  Pont Wi-Fi / REST / Solaire <-> Zigbee 3.0 Profalux Z300"));
  Serial.println(F("============================================================"));

  // 1. Charge la configuration persistante depuis la NVS
  loadVoletConfig(voletCfg);

  // 1b. Active la coexistence radio Wi-Fi + Zigbee 802.15.4 (indispensable sur ESP32-C6 !)
  esp_coex_wifi_i154_enable();
  esp_coex_preference_set(ESP_COEX_PREFER_WIFI);

  // 2. Connecte le Wi-Fi, démarre mDNS et configure l'horloge NTP suisse
  connectWifiInitial();

  // 3. Démarre le coordinateur Zigbee 3.0 Profalux (tâche FreeRTOS dédiée)
  zigbeeBridge.begin(&voletCfg);

  // 3b. Détecte et initialise le module radio CC1101 868 MHz (si branché en SPI)
  cc1101Bridge.begin();

  // 4. Démarre le planificateur solaire NOAA et charge les règles NVS
  solarScheduler.begin(&voletCfg);

  // 4b. Démarre le planificateur chauffage NodOn + Boosts + Retour vacances Shelly
  heaterScheduler.begin(&zigbeeBridge, &solarScheduler);

  // 5. Démarre le serveur Web REST + interface embarquée sur le port 80
  webApi.begin(&voletCfg, &zigbeeBridge, &solarScheduler, &cc1101Bridge, &cloudRelay, &heaterScheduler);

  // 6. Démarre le relais Cloud 4G (contrôle à distance Salon Zigbee + 868 MHz CC1101)
  cloudRelay.begin(&zigbeeBridge, &cc1101Bridge);

  voletLog("info", "Système prêt. Maintenez le bouton BOOT 5s pour appairer un volet Profalux.");
}

void loop() {
  webApi.handleClient();
  cloudRelay.loop();
  cc1101Bridge.loop();
  zigbeeBridge.loop();
  handleWifiAndNtp();
  handleBootButton();
  handleScheduledActions();
  heaterScheduler.loop();
  updateStatusLed();
  delay(2);
}
