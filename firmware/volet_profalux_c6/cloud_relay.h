#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <HTTPClient.h>
#include "config.h"
#include "zigbee_profalux.h"

// ============================================================================
// RELAIS CLOUD 4G HTTPS (ntfy.sh) — CONTRÔLE À DISTANCE SANS PC NI RASPBERRY
// - Écoute le canal privé chiffré HTTPS toutes les 4s dans une tâche dédiée
// - Vérifie le secret JSON ("key") + ignore les messages déjà traités
// - Pilote le Volet Salon (Zigbee) ET relaie en Wi-Fi local vers OpenProfalux
// ============================================================================
class CloudRelay4G {
public:
  void begin(ZigbeeProfaluxBridge* zb) {
    _zb = zb;
    if (_taskHandle != nullptr) return;
    xTaskCreate(
      relayTaskEntry,
      "cloud_4g",
      4096,
      this,
      1,
      &_taskHandle
    );
    voletLog("info", "Relais Cloud 4G HTTPS démarré (Salon + OpenProfalux à distance).");
  }

  bool isOnline() const { return _lastPollOk; }
  uint32_t getHandledCount() const { return _handledCount; }

private:
  ZigbeeProfaluxBridge* _zb = nullptr;
  TaskHandle_t _taskHandle = nullptr;
  String _lastMsgId;
  volatile bool _lastPollOk = false;
  volatile uint32_t _handledCount = 0;

  static void relayTaskEntry(void* param) {
    auto* self = static_cast<CloudRelay4G*>(param);
    self->runLoop();
  }

  static bool extractJsonStr(const String& src, const char* key, String& out) {
    String pat = String("\"") + key + "\":";
    int kIdx = src.indexOf(pat);
    if (kIdx < 0) return false;
    int col = kIdx + pat.length() - 1;
    int q1 = src.indexOf('"', col + 1);
    if (q1 < 0) return false;
    String res;
    for (int i = q1 + 1; i < (int)src.length(); ++i) {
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

  void relayToOpenProfalux(const String& hostRaw, const String& shutterId, const String& cmd) {
    String base = hostRaw.length() > 0 ? hostRaw : String(OPENPROFALUX_DEFAULT_HOST);
    while (base.endsWith("/")) base.remove(base.length() - 1);
    String url = base + "/api/shutter";
    String body = String("{\"id\":\"") + jsonEscape(shutterId) + "\",\"cmd\":\"" + jsonEscape(cmd) + "\"}";

    WiFiClient client;
    HTTPClient http;
    http.setTimeout(3500);
    if (http.begin(client, url)) {
      http.addHeader("Content-Type", "application/json");
      int code = http.POST(body);
      http.end();
      voletLogf(code >= 200 && code < 300 ? "info" : "warn",
                "Relais 4G -> OpenProfalux (%s, id=%s, cmd=%s) HTTP %d",
                base.c_str(), shutterId.c_str(), cmd.c_str(), code);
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
        relayToOpenProfalux(host, id, cmd);
        _handledCount++;
      }
    }
  }

  void pollOnce() {
    if (WiFi.status() != WL_CONNECTED) {
      _lastPollOk = false;
      return;
    }

    String url = String("http://ntfy.sh/") + CLOUD_RELAY_TOPIC + "/json?poll=1&since=" +
                 (_lastMsgId.length() > 0 ? _lastMsgId : String("15s"));

    WiFiClient client;
    client.setTimeout(3);

    HTTPClient http;
    http.setTimeout(3500);
    if (!http.begin(client, url)) {
      _lastPollOk = false;
      return;
    }

    int code = http.GET();
    if (code == 200) {
      _lastPollOk = true;
      String body = http.getString();
      int pos = 0;
      while (pos < (int)body.length()) {
        int nl = body.indexOf('\n', pos);
        String line = (nl < 0) ? body.substring(pos) : body.substring(pos, nl);
        line.trim();
        if (line.length() > 2) {
          String ev, msgId, msgBody;
          extractJsonStr(line, "event", ev);
          if (ev == "message") {
            extractJsonStr(line, "id", msgId);
            if (msgId.length() > 0 && msgId != _lastMsgId) {
              _lastMsgId = msgId;
              if (extractJsonStr(line, "message", msgBody)) {
                processCommandPayload(msgBody);
              }
            }
          }
        }
        if (nl < 0) break;
        pos = nl + 1;
      }
    } else {
      _lastPollOk = false;
    }
    http.end();
  }

  void runLoop() {
    // Attendre que le Wi-Fi et Zigbee soient prêts au démarrage
    vTaskDelay(pdMS_TO_TICKS(5000));
    while (true) {
      pollOnce();
      vTaskDelay(pdMS_TO_TICKS(3000));
    }
  }
};
