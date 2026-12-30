#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>
#include <time.h>
#include "config.h"
#include "zigbee_profalux.h"
#include "cc1101_profalux.h"

// ============================================================================
// RELAIS CLOUD 4G (ntfy.sh) — CONTRÔLE À DISTANCE SANS PC NI RASPBERRY
// - Écoute le canal privé toutes les 3s dans une tâche dédiée
// - Vérifie le secret JSON ("key") + ignore les messages déjà traités ou périmés
// - Pilote le Volet Salon (Zigbee) ET relaie en Wi-Fi local vers OpenProfalux
//   (avec résolution mDNS automatique si l'adresse est en .local)
// ============================================================================
#ifndef CLOUD_STATE_TOPIC
  #define CLOUD_STATE_TOPIC "YOUR_CLOUD_STATE_TOPIC"
#endif

class CloudRelay4G {
public:
  void begin(ZigbeeProfaluxBridge* zb, CC1101Profalux868* cc1101 = nullptr) {
    _zb = zb;
    _cc1101 = cc1101;
    if (_taskHandle != nullptr) return;
    xTaskCreate(
      relayTaskEntry,
      "cloud_4g",
      8192,
      this,
      1,
      &_taskHandle
    );
    voletLog("info", "Relais Cloud 4G démarré (Salon + OpenProfalux à distance).");
  }

  void loop() {
    String payload;
    while (dequeuePayload(payload)) {
      processCommandPayload(payload);
    }
  }

  bool isOnline() const { return _lastPollOk; }
  int getLastHttpCode() const { return _lastHttpCode; }
  uint32_t getHandledCount() const { return _handledCount; }

private:
  static constexpr size_t QUEUE_CAP = 8;
  ZigbeeProfaluxBridge* _zb = nullptr;
  CC1101Profalux868* _cc1101 = nullptr;
  TaskHandle_t _taskHandle = nullptr;
  String _lastMsgId;
  String _cachedMdnsHost;
  String _cachedMdnsIp;
  volatile bool _lastPollOk = false;
  volatile int _lastHttpCode = 0;
  volatile uint32_t _handledCount = 0;
  uint32_t _lastPublishedVer = 0;
  unsigned long _lastPublishMs = 0;
  portMUX_TYPE _qMux = portMUX_INITIALIZER_UNLOCKED;
  String _queue[QUEUE_CAP];
  size_t _qHead = 0;
  size_t _qTail = 0;
  size_t _qCount = 0;

  void enqueuePayload(const String& p) {
    portENTER_CRITICAL(&_qMux);
    if (_qCount < QUEUE_CAP) {
      _queue[_qTail] = p;
      _qTail = (_qTail + 1) % QUEUE_CAP;
      _qCount++;
    }
    portEXIT_CRITICAL(&_qMux);
  }

  bool dequeuePayload(String& out) {
    bool ok = false;
    portENTER_CRITICAL(&_qMux);
    if (_qCount > 0) {
      out = _queue[_qHead];
      _queue[_qHead] = "";
      _qHead = (_qHead + 1) % QUEUE_CAP;
      _qCount--;
      ok = true;
    }
    portEXIT_CRITICAL(&_qMux);
    return ok;
  }

  static void relayTaskEntry(void* param) {
    auto* self = static_cast<CloudRelay4G*>(param);
    self->runLoop();
  }

  static bool extractJsonStr(const String& src, const char* key, String& out) {
    String pat = String("\"") + key + "\":";
    int kIdx = src.indexOf(pat);
    if (kIdx < 0) return false;
    int i = kIdx + pat.length();
    while (i < (int)src.length() && (src[i] == ' ' || src[i] == '\t' || src[i] == '\r' || src[i] == '\n')) ++i;
    if (i >= (int)src.length() || src[i] != '"') return false;
    String res;
    for (++i; i < (int)src.length(); ++i) {
      char c = src[i];
      if (c == '\\' && i + 1 < (int)src.length()) {
        char n = src[++i];
        if (n == '"' || n == '\\' || n == '/') res += n;
        else if (n == 'n') res += '\n';
        else res += n;
      } else if (c == '"') {
        out = res;
        return true;
      } else {
        res += c;
      }
    }
    return false;
  }

  static bool extractJsonInt(const String& src, const char* key, int& out) {
    String pat = String("\"") + key + "\":";
    int kIdx = src.indexOf(pat);
    if (kIdx < 0) return false;
    int col = kIdx + pat.length() - 1;
    int i = col + 1;
    while (i < (int)src.length() && (src[i] == ' ' || src[i] == '\t')) ++i;
    int start = i;
    if (i < (int)src.length() && (src[i] == '-' || src[i] == '+')) ++i;
    while (i < (int)src.length() && isDigit(src[i])) ++i;
    if (i == start) return false;
    out = src.substring(start, i).toInt();
    return true;
  }

  String resolveLocalBaseUrl(const String& base) {
    String scheme = "http://";
    int start = 0;
    if (base.startsWith("http://")) {
      start = 7;
    } else if (base.startsWith("https://")) {
      scheme = "https://";
      start = 8;
    }
    int slash = base.indexOf('/', start);
    String hostPort = (slash < 0) ? base.substring(start) : base.substring(start, slash);
    String path = (slash < 0) ? String("") : base.substring(slash);

    int colon = hostPort.indexOf(':');
    String host = (colon < 0) ? hostPort : hostPort.substring(0, colon);
    String port = (colon < 0) ? String("") : hostPort.substring(colon);

    String hostLower = host;
    hostLower.toLowerCase();
    if (!hostLower.endsWith(".local")) {
      return base;
    }

    String mdnsName = host.substring(0, host.length() - 6);
    if (_cachedMdnsHost == mdnsName && _cachedMdnsIp.length() > 0) {
      return scheme + _cachedMdnsIp + port + path;
    }

    IPAddress ip = MDNS.queryHost(mdnsName.c_str(), 1500);
    if (ip != INADDR_NONE) {
      _cachedMdnsHost = mdnsName;
      _cachedMdnsIp = ip.toString();
      voletLogf("info", "mDNS résolu : %s.local -> %s", mdnsName.c_str(), _cachedMdnsIp.c_str());
      return scheme + _cachedMdnsIp + port + path;
    }
    voletLogf("warn", "mDNS introuvable pour %s.local (utilise son IP fixe en Réglages)", mdnsName.c_str());
    return base;
  }

  void relayToOpenProfalux(const String& hostRaw, const String& shutterId, const String& cmd) {
    String base = hostRaw.length() > 0 ? hostRaw : String(OPENPROFALUX_DEFAULT_HOST);
    while (base.endsWith("/")) base.remove(base.length() - 1);
    String resolved = resolveLocalBaseUrl(base);
    String url = resolved + "/api/shutter";
    String body = String("{\"id\":\"") + jsonEscape(shutterId) + "\",\"cmd\":\"" + jsonEscape(cmd) + "\"}";

    WiFiClient client;
    HTTPClient http;
    http.setTimeout(3500);
    if (http.begin(client, url)) {
      http.addHeader("Content-Type", "application/json");
      int code = http.POST(body);
      http.end();
      if (code < 0 && _cachedMdnsIp.length() > 0) {
        // Invalide le cache mDNS si l'IP d'OpenProfalux a changé
        _cachedMdnsHost = "";
        _cachedMdnsIp = "";
      }
      voletLogf(code >= 200 && code < 300 ? "info" : "warn",
                "Relais 4G -> OpenProfalux (%s, id=%s, cmd=%s) HTTP %d",
                resolved.c_str(), shutterId.c_str(), cmd.c_str(), code);
    }
  }

  void processCommandPayload(const String& payload) {
    String key;
    if (!extractJsonStr(payload, "key", key) || key != CLOUD_RELAY_SECRET) {
      return; // Ignorer tout message sans le secret
    }

    String target;
    String action;
    extractJsonStr(payload, "target", target);
    extractJsonStr(payload, "action", action);

    if (target == "esp32" || target == "salon" || target.length() == 0) {
      if (!_zb) return;
      int val = 50;
      extractJsonInt(payload, "value", val);
      voletLogf("info", "Commande 4G reçue -> Salon : %s (%d%%)", action.c_str(), val);
      if (action == "open") _zb->open(-1);
      else if (action == "close") _zb->close(-1);
      else if (action == "stop") _zb->stop(-1);
      else if (action == "position") _zb->setPosition(val, -1);
      _handledCount++;
    } else if (target == "openprofalux") {
      String id, cmd, host;
      extractJsonStr(payload, "id", id);
      extractJsonStr(payload, "cmd", cmd);
      extractJsonStr(payload, "host", host);
      if (cmd.length() == 0) {
        cmd = (action == "open") ? "up" : (action == "close") ? "down" : "stop";
      }
      if (id.length() > 0) {
        if (_cc1101 && _cc1101->isDetected()) {
          voletLogf("info", "Commande 4G reçue -> CC1101 local (%s : %s)", id.c_str(), cmd.c_str());
          _cc1101->sendCommand(id, cmd);
        } else {
          relayToOpenProfalux(host, id, cmd);
        }
        _handledCount++;
      }
    } else if (target == "heater") {
      if (!_zb) return;
      String addrStr, modeStr;
      int ep = 1;
      extractJsonStr(payload, "addr", addrStr);
      extractJsonStr(payload, "mode", modeStr);
      extractJsonInt(payload, "endpoint", ep);
      int mode = -1;
      if (modeStr == "off") mode = 0;
      else if (modeStr == "comfort") mode = 1;
      else if (modeStr == "eco") mode = 2;
      else if (modeStr == "frost") mode = 3;
      else if (modeStr == "comfort_1") mode = 4;
      else if (modeStr == "comfort_2") mode = 5;
      if (addrStr.length() > 0 && mode >= 0) {
        uint16_t addr = (uint16_t)strtoul(addrStr.c_str(), nullptr, 0);
        voletLogf("info", "Commande 4G -> Chauffage NodOn (%s : %s)", addrStr.c_str(), modeStr.c_str());
        _zb->setPilotWireMode(addr, (uint8_t)constrain(ep, 1, 240), (uint8_t)mode);
        _handledCount++;
      }
    } else if (target == "shelly") {
      String host, onStr;
      extractJsonStr(payload, "host", host);
      extractJsonStr(payload, "on", onStr);
      if (host.length() > 0) {
        while (host.endsWith("/")) host.remove(host.length() - 1);
        if (!host.startsWith("http://") && !host.startsWith("https://")) host = String("http://") + host;
        String resolved = resolveLocalBaseUrl(host);
        String url = resolved + "/rpc/Switch.Set?id=0&on=" + ((onStr == "true" || onStr == "1" || action == "on") ? "true" : "false");
        WiFiClient client;
        HTTPClient http;
        http.setTimeout(3000);
        if (http.begin(client, url)) {
          int code = http.GET();
          http.end();
          voletLogf(code >= 200 && code < 300 ? "info" : "warn",
                    "Relais 4G -> Shelly (%s) HTTP %d", resolved.c_str(), code);
        }
        _handledCount++;
      }
    }
  }

  void handleStreamLine(const String& rawLine) {
    String line = rawLine;
    line.trim();
    if (line.length() < 3 || line[0] != '{') return;

    String ev;
    if (!extractJsonStr(line, "event", ev)) return;
    if (ev == "open" || ev == "keepalive") {
      _lastPollOk = true;
      return;
    }
    if (ev != "message") return;

    String msgId, msgBody;
    extractJsonStr(line, "id", msgId);
    if (msgId.length() > 0 && msgId != _lastMsgId) {
      _lastMsgId = msgId;
      time_t nowSec = time(nullptr);
      bool hasNtp = (nowSec > 1700000000L);
      int msgTime = 0;
      bool stale = hasNtp && extractJsonInt(line, "time", msgTime) && (nowSec - (time_t)msgTime > 90);
      if (!stale && extractJsonStr(line, "message", msgBody)) {
        enqueuePayload(msgBody);
      }
    }
  }

  void streamSession() {
    if (WiFi.status() != WL_CONNECTED) {
      _lastPollOk = false;
      vTaskDelay(pdMS_TO_TICKS(3000));
      return;
    }

    WiFiClient client;
    if (!client.connect("ntfy.sh", 80, 5000)) {
      _lastPollOk = false;
      _lastHttpCode = -1;
      vTaskDelay(pdMS_TO_TICKS(5000));
      return;
    }

    String path = String("/") + CLOUD_RELAY_TOPIC + "/json?since=" +
                  (_lastMsgId.length() > 0 ? _lastMsgId : String("15s"));
    client.print(String("GET ") + path + " HTTP/1.0\r\n"
                 "Host: ntfy.sh\r\n"
                 "User-Agent: VoletProfalux-ESP32C6/1.0\r\n"
                 "Connection: close\r\n\r\n");

    unsigned long hdrStart = millis();
    while (client.connected() && !client.available() && (millis() - hdrStart) < 5000UL) {
      vTaskDelay(pdMS_TO_TICKS(20));
    }
    if (!client.available()) {
      client.stop();
      _lastPollOk = false;
      _lastHttpCode = -2;
      vTaskDelay(pdMS_TO_TICKS(5000));
      return;
    }

    String statusLine = client.readStringUntil('\n');
    int sp1 = statusLine.indexOf(' ');
    int httpCode = (sp1 > 0) ? statusLine.substring(sp1 + 1).toInt() : -3;
    _lastHttpCode = httpCode;

    while (client.connected() && (millis() - hdrStart) < 5000UL) {
      if (!client.available()) {
        vTaskDelay(pdMS_TO_TICKS(10));
        continue;
      }
      String h = client.readStringUntil('\n');
      h.trim();
      if (h.length() == 0) break;
    }

    if (httpCode != 200) {
      client.stop();
      _lastPollOk = false;
      vTaskDelay(pdMS_TO_TICKS(httpCode == 429 ? 35000 : 8000));
      return;
    }

    _lastPollOk = true;
    unsigned long lastRxMs = millis();
    String lineBuf;
    lineBuf.reserve(384);

    // Flux persistant : 1 seule connexion TCP, latence < 0.2s et zéro HTTP 429
    while (WiFi.status() == WL_CONNECTED && client.connected()) {
      while (client.available()) {
        char c = (char)client.read();
        lastRxMs = millis();
        if (c == '\n') {
          if (lineBuf.length() > 0) {
            handleStreamLine(lineBuf);
            lineBuf = "";
          }
        } else if (c != '\r' && lineBuf.length() < 1024) {
          lineBuf += c;
        }
      }
      maybePublishState();
      if ((millis() - lastRxMs) > 120000UL) {
        break;
      }
      vTaskDelay(pdMS_TO_TICKS(30));
    }

    client.stop();
    _lastPollOk = false;
    vTaskDelay(pdMS_TO_TICKS(4000));
  }

  void maybePublishState() {
    uint32_t ver = (_zb ? _zb->getStateVersion() : 0) + (_cc1101 ? _cc1101->getStateVersion() : 0);
    unsigned long now = millis();
    if (ver == _lastPublishedVer && _lastPublishMs != 0) return;
    if (_lastPublishMs != 0 && (now - _lastPublishMs) < 2000UL) return;
    if (WiFi.status() != WL_CONNECTED) return;

    String body = "{";
    body += "\"salon\":";       body += String(_zb ? _zb->getPosition() : 100);
    body += ",\"salonTarget\":"; body += String(_zb ? _zb->getTargetPosition() : 100);
    body += ",\"s868\":";       body += (_cc1101 ? _cc1101->getShuttersStateJson() : String("[]"));
    body += ",\"ts\":";         body += String((unsigned long)time(nullptr));
    body += "}";

    WiFiClient pubClient;
    if (pubClient.connect("ntfy.sh", 80, 3000)) {
      pubClient.print(String("POST /") + CLOUD_STATE_TOPIC + " HTTP/1.0\r\n"
                      "Host: ntfy.sh\r\n"
                      "Content-Type: text/plain; charset=utf-8\r\n"
                      "Content-Length: " + String(body.length()) + "\r\n"
                      "Connection: close\r\n\r\n");
      pubClient.print(body);
      unsigned long t0 = millis();
      while (pubClient.connected() && !pubClient.available() && (millis() - t0) < 1500UL) {
        vTaskDelay(pdMS_TO_TICKS(10));
      }
      pubClient.stop();
      _lastPublishedVer = ver;
      _lastPublishMs = now;
    }
  }

  void runLoop() {
    // Attendre que le Wi-Fi et Zigbee soient prêts au démarrage
    vTaskDelay(pdMS_TO_TICKS(5000));
    while (true) {
      streamSession();
    }
  }
};
