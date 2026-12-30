#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <WiFiClient.h>
#include <HTTPClient.h>
#include <time.h>
#include <stdlib.h>

#include "config.h"
#include "zigbee_profalux.h"
#include "solar_scheduler.h"

// ============================================================================
// PLANIFICATEUR AUTONOME CHAUFFAGE NODON + BOOSTS + RETOUR VACANCES SHELLY
// ============================================================================
struct HeaterScheduleRule {
  String  id;
  String  name;
  bool    enabled    = true;
  uint8_t daysMask   = 0x7F; // bits 0..6 (0=Dimanche .. 6=Samedi)
  int     hour       = 7;    // 0..23
  int     minute     = 0;    // 0..59
  String  targetAddr = "";   // "" = tous les radiateurs appairés, sinon ex: "0x1234"
  String  mode       = "comfort"; // "comfort" | "eco" | "frost" | "off"
};

struct HeaterBoostTimer {
  bool          active   = false;
  uint16_t      addr     = ZB_INVALID_SHORT_ADDR;
  uint8_t       endpoint = 1;
  unsigned long endMs    = 0;
};

struct ShellyBoostTimer {
  bool          active = false;
  String        host;
  unsigned long endMs  = 0;
};

class HeaterScheduler {
public:
  static constexpr int MAX_RULES         = 12;
  static constexpr int MAX_HEATER_BOOSTS = 4;
  static constexpr int MAX_SHELLY_BOOSTS = 4;
  static constexpr const char* NVS_NAMESPACE = "heat_sch";

  void begin(ZigbeeProfaluxBridge* zb, SolarScheduler* solarSched) {
    _zb         = zb;
    _solarSched = solarSched;
    _lastCheckedMinuteKey = -1;
    _lastLoopPollMs = 0;
    loadFromNvs();
    voletLogf("info", "Planificateur chauffage chargé : %d règle(s), retour vacances=\"%s\"",
              _ruleCount, _vacationReturnDate.c_str());
  }

  // Convertit une chaîne de mode Fil Pilote NodOn en entier ZCL (0..5), ou -1 si invalide
  static int parsePilotWireMode(const String& m) {
    String s = m;
    s.trim();
    s.toLowerCase();
    if (s == "off" || s == "arret" || s == "0") return 0;
    if (s == "comfort" || s == "confort" || s == "1") return 1;
    if (s == "eco" || s == "2") return 2;
    if (s == "frost" || s == "frost_protection" || s == "hors_gel" || s == "3") return 3;
    if (s == "comfort_1" || s == "comfort_-1" || s == "4") return 4;
    if (s == "comfort_2" || s == "comfort_-2" || s == "5") return 5;
    return -1;
  }

  static String normalizeModeString(const String& m) {
    int code = parsePilotWireMode(m);
    switch (code) {
      case 0: return "off";
      case 1: return "comfort";
      case 2: return "eco";
      case 3: return "frost";
      case 4: return "comfort_1";
      case 5: return "comfort_2";
      default: return "eco";
    }
  }

  // Pilote un relais Shelly Gen2+ (/rpc/Switch.Set?id=0&on=true|false)
  static int sendShellySwitch(const String& hostRaw, bool turnOn) {
    String host = hostRaw;
    host.trim();
    if (host.length() == 0) return -1;
    while (host.endsWith("/")) host.remove(host.length() - 1);
    if (!host.startsWith("http://") && !host.startsWith("https://")) {
      host = String("http://") + host;
    }
    String url = host + "/rpc/Switch.Set?id=0&on=" + (turnOn ? "true" : "false");

    WiFiClient client;
    HTTPClient http;
    http.setTimeout(3000);
    int code = -1;
    if (http.begin(client, url)) {
      code = http.GET();
      http.end();
    }
    bool ok = (code >= 200 && code < 300);
    voletLogf(ok ? "info" : "warn", "Relais Shelly (%s -> %s) HTTP %d",
              host.c_str(), turnOn ? "ON" : "OFF", code);
    return code;
  }

  // Démarre un boost sèche-serviette / radiateur : passe en Confort puis revient en Éco après `minutes`
  bool startHeaterBoost(uint16_t addr, uint8_t endpoint, int minutes) {
    if (!_zb || addr == ZB_INVALID_SHORT_ADDR) return false;
    if (endpoint == 0) endpoint = 1;
    minutes = constrain(minutes, 1, 240);

    if (!_zb->setPilotWireMode(addr, endpoint, 1)) { // 1 = comfort
      return false;
    }

    unsigned long endMs = millis() + (static_cast<unsigned long>(minutes) * 60000UL);
    int slot = -1;
    for (int i = 0; i < MAX_HEATER_BOOSTS; ++i) {
      if (_heaterBoosts[i].active && _heaterBoosts[i].addr == addr) {
        slot = i;
        break;
      }
      if (!_heaterBoosts[i].active && slot < 0) {
        slot = i;
      }
    }
    if (slot < 0) slot = 0; // Écrase le plus ancien si plein

    _heaterBoosts[slot].active   = true;
    _heaterBoosts[slot].addr     = addr;
    _heaterBoosts[slot].endpoint = endpoint;
    _heaterBoosts[slot].endMs    = endMs;

    voletLogf("info", "Boost chauffage démarré : addr=0x%04X ep=%u -> Confort (%d min, retour Éco auto).",
              addr, endpoint, minutes);
    return true;
  }

  // Démarre un boost chauffe-eau Shelly : ON immédiat puis OFF automatique après `minutes` (défaut 60)
  bool startShellyBoost(const String& hostRaw, int minutes, int& outHttpCode) {
    String host = hostRaw;
    host.trim();
    if (host.length() == 0) {
      outHttpCode = -1;
      return false;
    }
    minutes = constrain(minutes, 1, 480);

    outHttpCode = sendShellySwitch(host, true);
    if (outHttpCode < 200 || outHttpCode >= 300) {
      return false;
    }

    unsigned long endMs = millis() + (static_cast<unsigned long>(minutes) * 60000UL);
    int slot = -1;
    for (int i = 0; i < MAX_SHELLY_BOOSTS; ++i) {
      if (_shellyBoosts[i].active && _shellyBoosts[i].host == host) {
        slot = i;
        break;
      }
      if (!_shellyBoosts[i].active && slot < 0) {
        slot = i;
      }
    }
    if (slot < 0) slot = 0;

    _shellyBoosts[slot].active = true;
    _shellyBoosts[slot].host   = host;
    _shellyBoosts[slot].endMs  = endMs;

    voletLogf("info", "Boost chauffe-eau Shelly démarré : %s -> ON (%d min, coupure OFF auto).",
              host.c_str(), minutes);
    return true;
  }

  // À appeler dans loop() Arduino
  void loop() {
    unsigned long nowMs = millis();
    if ((nowMs - _lastLoopPollMs) < 1000UL) return;
    _lastLoopPollMs = nowMs;

    // 1. Expiration des boosts radiateurs NodOn -> retour automatique en Éco (mode 2)
    for (int i = 0; i < MAX_HEATER_BOOSTS; ++i) {
      if (_heaterBoosts[i].active && static_cast<long>(nowMs - _heaterBoosts[i].endMs) >= 0) {
        uint16_t addr = _heaterBoosts[i].addr;
        uint8_t ep    = _heaterBoosts[i].endpoint;
        _heaterBoosts[i].active = false;
        voletLogf("info", "Fin Boost chauffage (addr=0x%04X ep=%u) -> retour automatique en mode Éco.", addr, ep);
        if (_zb) {
          _zb->setPilotWireMode(addr, ep, 2); // 2 = eco
        }
      }
    }

    // 2. Expiration des boosts chauffe-eau Shelly -> coupure OFF automatique
    for (int i = 0; i < MAX_SHELLY_BOOSTS; ++i) {
      if (_shellyBoosts[i].active && static_cast<long>(nowMs - _shellyBoosts[i].endMs) >= 0) {
        String host = _shellyBoosts[i].host;
        _shellyBoosts[i].active = false;
        voletLogf("info", "Fin Boost chauffe-eau Shelly (%s) -> coupure OFF automatique.", host.c_str());
        sendShellySwitch(host, false);
      }
    }

    // 3. Planification horaire NTP (1 fois par minute)
    if (!isNtpSynced()) return;

    time_t now = time(nullptr);
    struct tm localTm;
    localtime_r(&now, &localTm);

    int minuteKey = (localTm.tm_year * 400 + localTm.tm_yday) * 1440
                  + (localTm.tm_hour * 60 + localTm.tm_min);
    if (minuteKey == _lastCheckedMinuteKey) return;
    _lastCheckedMinuteKey = minuteKey;

    bool vacMode = (_solarSched && _solarSched->isVacationMode());
    uint8_t todayBit = static_cast<uint8_t>(1u << localTm.tm_wday);

    // 3a. Règles du planning chauffage NodOn
    if (_zb && _ruleCount > 0) {
      for (int i = 0; i < _ruleCount; ++i) {
        const HeaterScheduleRule& r = _rules[i];
        if (!r.enabled) continue;
        if ((r.daysMask & todayBit) == 0) continue;
        if (r.hour != localTm.tm_hour || r.minute != localTm.tm_min) continue;

        int modeCode = parsePilotWireMode(r.mode);
        if (modeCode < 0) continue;

        // En mode vacances, on ignore les règles Confort (1, 4, 5)
        if (vacMode && (modeCode == 1 || modeCode == 4 || modeCode == 5)) {
          voletLogf("info", "Planning chauffage \"%s\" ignoré (mode vacances actif).", r.name.c_str());
          continue;
        }

        if (r.targetAddr.length() == 0) {
          int sent = _zb->setAllHeatersPilotWireMode(static_cast<uint8_t>(modeCode));
          voletLogf("info", "Planning chauffage \"%s\" -> tous les radiateurs (%d) en mode %s.",
                    r.name.c_str(), sent, r.mode.c_str());
        } else {
          uint16_t addr = static_cast<uint16_t>(strtoul(r.targetAddr.c_str(), nullptr, 0));
          uint8_t ep = _zb->getEndpointForAddr(addr);
          bool ok = _zb->setPilotWireMode(addr, ep, static_cast<uint8_t>(modeCode));
          voletLogf(ok ? "info" : "warn", "Planning chauffage \"%s\" -> %s (ep=%u) en mode %s.",
                    r.name.c_str(), r.targetAddr.c_str(), ep, r.mode.c_str());
        }
      }
    }

    // 3b. Retour vacances : la veille de vacationReturnDate à 20h00, rallume les 2 Shelly
    if (vacMode && _vacationReturnDate.length() == 10 &&
        localTm.tm_hour == 20 && localTm.tm_min == 0 &&
        _lastReturnTriggeredDate != _vacationReturnDate) {
      struct tm tomorrowTm = localTm;
      tomorrowTm.tm_hour  = 12;
      tomorrowTm.tm_min   = 0;
      tomorrowTm.tm_sec   = 0;
      tomorrowTm.tm_mday += 1;
      tomorrowTm.tm_isdst = -1;
      time_t tomorrowT = mktime(&tomorrowTm);
      if (tomorrowT != static_cast<time_t>(-1)) {
        localtime_r(&tomorrowT, &tomorrowTm);
        char tomorrowBuf[16];
        snprintf(tomorrowBuf, sizeof(tomorrowBuf), "%04d-%02d-%02d",
                 tomorrowTm.tm_year + 1900, tomorrowTm.tm_mon + 1, tomorrowTm.tm_mday);
        if (_vacationReturnDate.equals(tomorrowBuf)) {
          _lastReturnTriggeredDate = _vacationReturnDate;
          voletLogf("info", "Veille de retour vacances (%s) à 20h00 : allumage automatique des chauffe-eau Shelly !",
                    _vacationReturnDate.c_str());
          if (_waterHeaterHost1.length() > 0) {
            sendShellySwitch(_waterHeaterHost1, true);
          }
          if (_waterHeaterHost2.length() > 0) {
            sendShellySwitch(_waterHeaterHost2, true);
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // SÉRIALISATION & MISE À JOUR DES RÈGLES CHAUFFAGE
  // --------------------------------------------------------------------------
  String getSchedulesJson() const {
    String json;
    json.reserve(_ruleCount * 160 + 64);
    json = "{\"ok\":true,\"schedules\":[";
    for (int i = 0; i < _ruleCount; ++i) {
      if (i > 0) json += ',';
      json += ruleToJson(_rules[i]);
    }
    json += "]}";
    return json;
  }

  bool updateSchedulesFromJson(const String& jsonBody) {
    String trimmed = jsonBody;
    trimmed.trim();
    if (trimmed.length() < 2) return false;

    String arrRaw;
    if (trimmed[0] == '[') {
      arrRaw = trimmed;
    } else if (trimmed[0] == '{') {
      if (!VoletJson::getArrayRaw(trimmed, "schedules", arrRaw)) {
        voletLog("warn", "POST /api/heater-schedules : champ 'schedules' manquant.");
        return false;
      }
    } else {
      return false;
    }

    HeaterScheduleRule parsed[MAX_RULES];
    int parsedCount = 0;
    int pos = 0;
    String elem;

    while (parsedCount < MAX_RULES && VoletJson::nextArrayElement(arrRaw, pos, elem)) {
      if (elem.length() < 2 || elem[0] != '{') continue;
      HeaterScheduleRule r;
      if (parseRuleObject(elem, parsedCount + 1, r)) {
        parsed[parsedCount++] = r;
      }
    }

    _ruleCount = parsedCount;
    for (int i = 0; i < _ruleCount; ++i) {
      _rules[i] = parsed[i];
    }

    saveRulesToNvs();
    voletLogf("info", "Planning chauffage sauvegardé en NVS : %d règle(s).", _ruleCount);
    return true;
  }

  // --------------------------------------------------------------------------
  // CONFIGURATION RETOUR VACANCES & CHAUFFE-EAU SHELLY
  // --------------------------------------------------------------------------
  String getVacationConfigJson() const {
    String json;
    json.reserve(192);
    json = "{\"ok\":true,\"returnDate\":\"";
    json += jsonEscape(_vacationReturnDate);
    json += "\",\"shelly1\":\"";
    json += jsonEscape(_waterHeaterHost1);
    json += "\",\"shelly2\":\"";
    json += jsonEscape(_waterHeaterHost2);
    json += "\"}";
    return json;
  }

  bool updateVacationConfigFromJson(const String& jsonBody) {
    String trimmed = jsonBody;
    trimmed.trim();
    if (trimmed.length() < 2 || trimmed[0] != '{') return false;

    String tmp;
    bool changed = false;

    if (VoletJson::getString(trimmed, "returnDate", tmp)) {
      tmp.trim();
      if (tmp.length() == 0 || isValidIsoDate(tmp)) {
        if (tmp != _vacationReturnDate) {
          _vacationReturnDate = tmp;
          _lastReturnTriggeredDate = "";
        }
        changed = true;
      } else {
        voletLogf("warn", "POST /api/vacation-config : date invalide \"%s\" (attendu YYYY-MM-DD).", tmp.c_str());
        return false;
      }
    }
    if (VoletJson::getString(trimmed, "shelly1", tmp)) {
      tmp.trim();
      _waterHeaterHost1 = tmp;
      changed = true;
    }
    if (VoletJson::getString(trimmed, "shelly2", tmp)) {
      tmp.trim();
      _waterHeaterHost2 = tmp;
      changed = true;
    }

    if (!changed) return false;
    saveVacationConfigToNvs();
    voletLogf("info", "Config retour vacances sauvegardée : date=%s, shelly1=%s, shelly2=%s",
              _vacationReturnDate.c_str(), _waterHeaterHost1.c_str(), _waterHeaterHost2.c_str());
    return true;
  }

private:
  ZigbeeProfaluxBridge* _zb = nullptr;
  SolarScheduler*       _solarSched = nullptr;

  HeaterScheduleRule _rules[MAX_RULES];
  int                _ruleCount = 0;

  HeaterBoostTimer   _heaterBoosts[MAX_HEATER_BOOSTS];
  ShellyBoostTimer   _shellyBoosts[MAX_SHELLY_BOOSTS];

  String             _vacationReturnDate;
  String             _waterHeaterHost1;
  String             _waterHeaterHost2;
  String             _lastReturnTriggeredDate;

  int                _lastCheckedMinuteKey = -1;
  unsigned long      _lastLoopPollMs       = 0;

  static bool isValidIsoDate(const String& s) {
    if (s.length() != 10) return false;
    if (s[4] != '-' || s[7] != '-') return false;
    for (int i = 0; i < 10; ++i) {
      if (i == 4 || i == 7) continue;
      if (s[i] < '0' || s[i] > '9') return false;
    }
    int mo = s.substring(5, 7).toInt();
    int da = s.substring(8, 10).toInt();
    return (mo >= 1 && mo <= 12 && da >= 1 && da <= 31);
  }

  static String ruleToJson(const HeaterScheduleRule& r) {
    String s;
    s.reserve(160);
    s += "{\"id\":\"";
    s += jsonEscape(r.id);
    s += "\",\"name\":\"";
    s += jsonEscape(r.name);
    s += "\",\"enabled\":";
    s += r.enabled ? "true" : "false";
    s += ",\"daysMask\":";
    s += String(r.daysMask);
    s += ",\"hour\":";
    s += String(r.hour);
    s += ",\"minute\":";
    s += String(r.minute);
    s += ",\"targetAddr\":\"";
    s += jsonEscape(r.targetAddr);
    s += "\",\"mode\":\"";
    s += jsonEscape(r.mode);
    s += "\"}";
    return s;
  }

  static bool parseRuleObject(const String& objJson, int defaultIdx, HeaterScheduleRule& out) {
    out.id         = "hsch_" + String(defaultIdx);
    out.name       = "Chauffage " + String(defaultIdx);
    out.enabled    = true;
    out.daysMask   = 0x7F;
    out.hour       = 7;
    out.minute     = 0;
    out.targetAddr = "";
    out.mode       = "comfort";

    String tmpStr;
    bool tmpBool = true;
    int tmpInt = 0;

    if (VoletJson::getString(objJson, "id", tmpStr) && tmpStr.length() > 0) {
      out.id = tmpStr;
    }
    if (VoletJson::getString(objJson, "name", tmpStr) && tmpStr.length() > 0) {
      out.name = tmpStr;
    }
    if (VoletJson::getBool(objJson, "enabled", tmpBool)) {
      out.enabled = tmpBool;
    }
    if (VoletJson::getInt(objJson, "hour", tmpInt)) {
      out.hour = constrain(tmpInt, 0, 23);
    }
    if (VoletJson::getInt(objJson, "minute", tmpInt)) {
      out.minute = constrain(tmpInt, 0, 59);
    }
    if (VoletJson::getString(objJson, "targetAddr", tmpStr)) {
      tmpStr.trim();
      out.targetAddr = tmpStr;
    }
    if (VoletJson::getString(objJson, "mode", tmpStr) && tmpStr.length() > 0) {
      out.mode = normalizeModeString(tmpStr);
    }

    String daysArr;
    if (VoletJson::getInt(objJson, "daysMask", tmpInt)) {
      out.daysMask = static_cast<uint8_t>(tmpInt & 0x7F);
    } else if (VoletJson::getArrayRaw(objJson, "days", daysArr)) {
      uint8_t mask = 0;
      int pos = 0;
      String dayElem;
      while (VoletJson::nextArrayElement(daysArr, pos, dayElem)) {
        char* endPtr = nullptr;
        long d = strtol(dayElem.c_str(), &endPtr, 10);
        if (endPtr != dayElem.c_str() && d >= 0 && d <= 6) {
          mask |= static_cast<uint8_t>(1u << d);
        }
      }
      out.daysMask = mask;
    }

    return true;
  }

  void loadFromNvs() {
    _ruleCount = 0;
    _vacationReturnDate = "";
    _waterHeaterHost1   = "";
    _waterHeaterHost2   = "";

    Preferences prefs;
    if (!prefs.begin(NVS_NAMESPACE, true)) return;

    int cnt = prefs.getInt("cnt", 0);
    if (cnt < 0) cnt = 0;
    if (cnt > MAX_RULES) cnt = MAX_RULES;

    for (int i = 0; i < cnt; ++i) {
      String key = "r" + String(i);
      String raw = prefs.getString(key.c_str(), "");
      if (raw.length() >= 2 && raw[0] == '{') {
        HeaterScheduleRule r;
        if (parseRuleObject(raw, _ruleCount + 1, r)) {
          _rules[_ruleCount++] = r;
        }
      }
    }

    _vacationReturnDate = prefs.getString("vac_ret", "");
    _waterHeaterHost1   = prefs.getString("shelly1", "");
    _waterHeaterHost2   = prefs.getString("shelly2", "");
    prefs.end();
  }

  void saveRulesToNvs() const {
    Preferences prefs;
    if (!prefs.begin(NVS_NAMESPACE, false)) {
      voletLog("error", "Impossible d'ouvrir le namespace NVS heat_sch en écriture.");
      return;
    }
    prefs.putInt("cnt", _ruleCount);
    for (int i = 0; i < _ruleCount; ++i) {
      String key = "r" + String(i);
      prefs.putString(key.c_str(), ruleToJson(_rules[i]));
    }
    for (int i = _ruleCount; i < MAX_RULES; ++i) {
      String key = "r" + String(i);
      if (prefs.isKey(key.c_str())) {
        prefs.remove(key.c_str());
      }
    }
    prefs.end();
  }

  void saveVacationConfigToNvs() const {
    Preferences prefs;
    if (!prefs.begin(NVS_NAMESPACE, false)) {
      voletLog("error", "Impossible d'ouvrir le namespace NVS heat_sch pour config vacances.");
      return;
    }
    prefs.putString("vac_ret", _vacationReturnDate);
    prefs.putString("shelly1", _waterHeaterHost1);
    prefs.putString("shelly2", _waterHeaterHost2);
    prefs.end();
  }
};
