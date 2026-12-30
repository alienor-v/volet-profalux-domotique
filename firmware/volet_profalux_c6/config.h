#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <time.h>
#include <stdarg.h>
#include <freertos/FreeRTOS.h>
#include <freertos/portmacro.h>

// ============================================================================
// 1. SÉLECTION DE LA CARTE ESP32-C6
// ============================================================================
// Dans Arduino IDE, décommentez UNIQUEMENT votre carte ci-dessous.
// Dans PlatformIO, la carte est sélectionnée automatiquement via platformio.ini.
#if !defined(BOARD_ESP32_C6_DEVKITC_1) && !defined(BOARD_XIAO_ESP32_C6)
  #define BOARD_ESP32_C6_DEVKITC_1
  // #define BOARD_XIAO_ESP32_C6
#endif

#if defined(BOARD_ESP32_C6_DEVKITC_1)
  #define BOARD_NAME      "ESP32-C6-DevKitC-1"
  #define LED_PIN         8
  #define LED_IS_RGB      1
  #define LED_ACTIVE_LOW  0
  #define BOOT_BTN_PIN    9
#elif defined(BOARD_XIAO_ESP32_C6)
  #define BOARD_NAME      "Seeed XIAO ESP32-C6"
  #define LED_PIN         15
  #define LED_IS_RGB      0
  #define LED_ACTIVE_LOW  1
  #define BOOT_BTN_PIN    9
  // Commutateur d'antenne RF intégré sur XIAO ESP32-C6
  #define XIAO_RF_SW_EN_PIN  3
  #define XIAO_RF_SW_SEL_PIN 14
#else
  #error "Veuillez sélectionner BOARD_ESP32_C6_DEVKITC_1 ou BOARD_XIAO_ESP32_C6 dans config.h"
#endif

// ============================================================================
// 2. IDENTIFIANTS WI-FI & RÉSEAU (À MODIFIER AVANT LE TÉLÉVERSEMENT)
// ============================================================================
#ifndef WIFI_SSID
  #define WIFI_SSID "YOUR_WIFI_SSID_EXT"
#endif

#ifndef WIFI_PASS
  #define WIFI_PASS "YOUR_WIFI_PASSWORD"
#endif

#ifndef MDNS_HOSTNAME
  #define MDNS_HOSTNAME "volet"
#endif

// Relais Cloud 4G HTTPS (contrôle à distance sans PC, Salon + OpenProfalux)
#ifndef CLOUD_RELAY_TOPIC
  #define CLOUD_RELAY_TOPIC "YOUR_CLOUD_RELAY_TOPIC"
#endif
#ifndef CLOUD_RELAY_SECRET
  #define CLOUD_RELAY_SECRET "YOUR_CLOUD_RELAY_SECRET"
#endif
#ifndef OPENPROFALUX_DEFAULT_HOST
  #define OPENPROFALUX_DEFAULT_HOST "http://openprofalux.local"
#endif

// Informations produit (conformes à API_SPEC.md)
#define DEVICE_NAME       "Volet Profalux ESP32-C6"
#define FIRMWARE_VERSION  "1.0.0"

// Serveurs NTP (Suisse en priorité)
#define NTP_SERVER_1      "ch.pool.ntp.org"
#define NTP_SERVER_2      "pool.ntp.org"
#define NTP_SERVER_3      "time.nist.gov"

// ============================================================================
// 3. STRUCTURE DE CONFIGURATION PERSISTANTE (NVS)
// ============================================================================
struct VoletConfig {
  String city = "Cruseilles";
  double latitude = 46.0342;
  double longitude = 6.1072;
  String timezone = "CET-1CEST,M3.5.0,M10.5.0/3";
  String zigbeeMode = "window_covering"; // "window_covering" (0x0102) ou "dimmer" (0x0006/0x0008)
  bool invertDirection = false;
  int travelTimeSec = 28;
  String hostname = MDNS_HOSTNAME;
};

inline void initDefaultVoletConfig(VoletConfig& cfg) {
  cfg.city = "Cruseilles";
  cfg.latitude = 46.0342;
  cfg.longitude = 6.1072;
  cfg.timezone = "CET-1CEST,M3.5.0,M10.5.0/3";
  cfg.zigbeeMode = "window_covering";
  cfg.invertDirection = false;
  cfg.travelTimeSec = 28;
  cfg.hostname = MDNS_HOSTNAME;
}

inline void sanitizeVoletConfig(VoletConfig& cfg) {
  if (cfg.city.length() == 0) cfg.city = "Cruseilles";
  if (cfg.latitude < -90.0 || cfg.latitude > 90.0) cfg.latitude = 46.0342;
  if (cfg.longitude < -180.0 || cfg.longitude > 180.0) cfg.longitude = 6.1072;
  if (cfg.timezone.length() == 0) cfg.timezone = "CET-1CEST,M3.5.0,M10.5.0/3";
  if (cfg.zigbeeMode != "window_covering" && cfg.zigbeeMode != "dimmer") {
    cfg.zigbeeMode = "window_covering";
  }
  if (cfg.travelTimeSec < 5) cfg.travelTimeSec = 5;
  if (cfg.travelTimeSec > 180) cfg.travelTimeSec = 180;
  cfg.hostname.trim();
  cfg.hostname.toLowerCase();
  if (cfg.hostname.length() == 0) cfg.hostname = MDNS_HOSTNAME;
}

// ============================================================================
// 4. UTILITAIRES HORLOGE, LED & ÉCHAPPEMENT JSON
// ============================================================================
inline bool isNtpSynced() {
  time_t now = time(nullptr);
  return now > 1700000000; // > novembre 2023
}

inline String jsonEscape(const String& input) {
  String out;
  out.reserve(input.length() + 8);
  for (size_t i = 0; i < input.length(); ++i) {
    char c = input[i];
    switch (c) {
      case '"':  out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b";  break;
      case '\f': out += "\\f";  break;
      case '\n': out += "\\n";  break;
      case '\r': out += "\\r";  break;
      case '\t': out += "\\t";  break;
      default:
        if (static_cast<uint8_t>(c) < 0x20) {
          char buf[8];
          snprintf(buf, sizeof(buf), "\\u%04x", static_cast<uint8_t>(c));
          out += buf;
        } else {
          out += c;
        }
        break;
    }
  }
  return out;
}

inline void initBoardHardware() {
  pinMode(BOOT_BTN_PIN, INPUT_PULLUP);
#if defined(BOARD_XIAO_ESP32_C6)
  // Active le commutateur RF sur l'antenne céramique intégrée
  pinMode(XIAO_RF_SW_EN_PIN, OUTPUT);
  digitalWrite(XIAO_RF_SW_EN_PIN, LOW);
  delay(5);
  pinMode(XIAO_RF_SW_SEL_PIN, OUTPUT);
  digitalWrite(XIAO_RF_SW_SEL_PIN, LOW); // LOW = antenne intégrée, HIGH = antenne externe u.FL
#endif
#if !LED_IS_RGB
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LED_ACTIVE_LOW ? HIGH : LOW);
#endif
}

inline void setStatusLed(bool on, uint8_t r = 0, uint8_t g = 40, uint8_t b = 80) {
#if LED_IS_RGB
  if (on) {
    rgbLedWrite(LED_PIN, r, g, b);
  } else {
    rgbLedWrite(LED_PIN, 0, 0, 0);
  }
#else
  (void)r; (void)g; (void)b;
  digitalWrite(LED_PIN, on ? (LED_ACTIVE_LOW ? LOW : HIGH) : (LED_ACTIVE_LOW ? HIGH : LOW));
#endif
}

// ============================================================================
// 5. BUFFER CIRCULAIRE DE 50 LOGS (THREAD-SAFE POUR FREERTOS / ZIGBEE)
// ============================================================================
static constexpr size_t VOLET_LOG_CAPACITY = 50;

struct VoletLogEntry {
  char ts[16];
  char level[12];
  char msg[160];
};

namespace VoletLogInternal {
  static VoletLogEntry g_ring[VOLET_LOG_CAPACITY];
  static size_t g_head = 0;   // prochain slot d'écriture
  static size_t g_count = 0;  // nombre d'entrées valides (max 50)
  static portMUX_TYPE g_mux = portMUX_INITIALIZER_UNLOCKED;

  inline void formatTimestamp(char* out, size_t outSize) {
    time_t now = time(nullptr);
    if (now > 1700000000) {
      struct tm tmInfo;
      localtime_r(&now, &tmInfo);
      snprintf(out, outSize, "%02d:%02d:%02d", tmInfo.tm_hour, tmInfo.tm_min, tmInfo.tm_sec);
    } else {
      unsigned long sec = millis() / 1000UL;
      unsigned long h = (sec / 3600UL) % 100UL;
      unsigned long m = (sec / 60UL) % 60UL;
      unsigned long s = sec % 60UL;
      snprintf(out, outSize, "+%02lu:%02lu:%02lu", h, m, s);
    }
  }
}

inline void voletLog(const char* level, const char* msg) {
  if (!level) level = "info";
  if (!msg) msg = "";

  char tsBuf[16];
  VoletLogInternal::formatTimestamp(tsBuf, sizeof(tsBuf));

  portENTER_CRITICAL(&VoletLogInternal::g_mux);
  VoletLogEntry& slot = VoletLogInternal::g_ring[VoletLogInternal::g_head];
  strncpy(slot.ts, tsBuf, sizeof(slot.ts) - 1);
  slot.ts[sizeof(slot.ts) - 1] = '\0';
  strncpy(slot.level, level, sizeof(slot.level) - 1);
  slot.level[sizeof(slot.level) - 1] = '\0';
  strncpy(slot.msg, msg, sizeof(slot.msg) - 1);
  slot.msg[sizeof(slot.msg) - 1] = '\0';

  VoletLogInternal::g_head = (VoletLogInternal::g_head + 1) % VOLET_LOG_CAPACITY;
  if (VoletLogInternal::g_count < VOLET_LOG_CAPACITY) {
    VoletLogInternal::g_count++;
  }
  portEXIT_CRITICAL(&VoletLogInternal::g_mux);

  Serial.printf("[%s] [%s] %s\n", tsBuf, level, msg);
}

inline void voletLogf(const char* level, const char* fmt, ...) {
  char buf[160];
  va_list args;
  va_start(args, fmt);
  vsnprintf(buf, sizeof(buf), fmt, args);
  va_end(args);
  voletLog(level, buf);
}

inline String getVoletLogsJson() {
  // Buffer statique pour ne pas saturer la pile FreeRTOS de loopTask
  static VoletLogEntry snapshot[VOLET_LOG_CAPACITY];
  size_t count = 0;

  portENTER_CRITICAL(&VoletLogInternal::g_mux);
  count = VoletLogInternal::g_count;
  size_t start = (VoletLogInternal::g_head + VOLET_LOG_CAPACITY - count) % VOLET_LOG_CAPACITY;
  for (size_t i = 0; i < count; ++i) {
    snapshot[i] = VoletLogInternal::g_ring[(start + i) % VOLET_LOG_CAPACITY];
  }
  portEXIT_CRITICAL(&VoletLogInternal::g_mux);

  String json;
  json.reserve(count * 96 + 32);
  json = "{\"logs\":[";
  for (size_t i = 0; i < count; ++i) {
    if (i > 0) json += ',';
    json += "{\"ts\":\"";
    json += jsonEscape(String(snapshot[i].ts));
    json += "\",\"level\":\"";
    json += jsonEscape(String(snapshot[i].level));
    json += "\",\"msg\":\"";
    json += jsonEscape(String(snapshot[i].msg));
    json += "\"}";
  }
  json += "]}";
  return json;
}

// ============================================================================
// 6. CHARGEMENT ET SAUVEGARDE NVS (Preferences)
// ============================================================================
inline bool loadVoletConfig(VoletConfig& cfg) {
  initDefaultVoletConfig(cfg);
  Preferences prefs;
  if (!prefs.begin("volet_cfg", true)) {
    voletLog("warn", "Configuration NVS introuvable, valeurs par défaut (Lausanne) appliquées.");
    return false;
  }

  cfg.city            = prefs.getString("city", cfg.city);
  cfg.latitude        = prefs.getDouble("lat", cfg.latitude);
  cfg.longitude       = prefs.getDouble("lon", cfg.longitude);
  cfg.timezone        = prefs.getString("tz", cfg.timezone);
  cfg.zigbeeMode      = prefs.getString("zb_mode", cfg.zigbeeMode);
  cfg.invertDirection = prefs.getBool("invert", cfg.invertDirection);
  cfg.travelTimeSec   = prefs.getInt("travel_s", cfg.travelTimeSec);
  cfg.hostname        = prefs.getString("hostname", cfg.hostname);
  prefs.end();

  sanitizeVoletConfig(cfg);
  voletLogf("info", "Config chargée: %s (%.4f, %.4f), mode=%s, course=%ds",
            cfg.city.c_str(), cfg.latitude, cfg.longitude,
            cfg.zigbeeMode.c_str(), cfg.travelTimeSec);
  return true;
}

inline bool saveVoletConfig(const VoletConfig& inCfg) {
  VoletConfig cfg = inCfg;
  sanitizeVoletConfig(cfg);

  Preferences prefs;
  if (!prefs.begin("volet_cfg", false)) {
    voletLog("error", "Impossible d'ouvrir le namespace NVS volet_cfg en écriture.");
    return false;
  }

  prefs.putString("city", cfg.city);
  prefs.putDouble("lat", cfg.latitude);
  prefs.putDouble("lon", cfg.longitude);
  prefs.putString("tz", cfg.timezone);
  prefs.putString("zb_mode", cfg.zigbeeMode);
  prefs.putBool("invert", cfg.invertDirection);
  prefs.putInt("travel_s", cfg.travelTimeSec);
  prefs.putString("hostname", cfg.hostname);
  prefs.end();

  voletLogf("info", "Config sauvegardée en NVS: %s, mode=%s, invert=%s, course=%ds",
            cfg.city.c_str(), cfg.zigbeeMode.c_str(),
            cfg.invertDirection ? "true" : "false", cfg.travelTimeSec);
  return true;
}
