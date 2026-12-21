#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <time.h>
#include <math.h>
#include <stdlib.h>
#include "config.h"

// ============================================================================
// 1. PARSEUR JSON LÉGER SANS DÉPENDANCE EXTERNE (PARTAGÉ PAR SCHEDULER & API)
// ============================================================================
namespace VoletJson {

inline void skipWs(const String& s, int& pos) {
  int len = s.length();
  while (pos < len) {
    char c = s[pos];
    if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
      pos++;
    } else {
      break;
    }
  }
}

inline int hexDigit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
  if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
  return -1;
}

inline void appendUtf8(String& out, uint16_t code) {
  if (code < 0x80) {
    out += static_cast<char>(code);
  } else if (code < 0x800) {
    out += static_cast<char>(0xC0 | (code >> 6));
    out += static_cast<char>(0x80 | (code & 0x3F));
  } else {
    out += static_cast<char>(0xE0 | (code >> 12));
    out += static_cast<char>(0x80 | ((code >> 6) & 0x3F));
    out += static_cast<char>(0x80 | (code & 0x3F));
  }
}

inline bool parseString(const String& s, int& pos, String& out) {
  skipWs(s, pos);
  int len = s.length();
  if (pos >= len || s[pos] != '"') return false;
  pos++; // consomme '"'
  out = "";

  while (pos < len) {
    char c = s[pos++];
    if (c == '"') {
      return true;
    }
    if (c == '\\') {
      if (pos >= len) return false;
      char esc = s[pos++];
      switch (esc) {
        case '"':  out += '"';  break;
        case '\\': out += '\\'; break;
        case '/':  out += '/';  break;
        case 'b':  out += '\b'; break;
        case 'f':  out += '\f'; break;
        case 'n':  out += '\n'; break;
        case 'r':  out += '\r'; break;
        case 't':  out += '\t'; break;
        case 'u': {
          if (pos + 4 > len) return false;
          int h0 = hexDigit(s[pos]);
          int h1 = hexDigit(s[pos + 1]);
          int h2 = hexDigit(s[pos + 2]);
          int h3 = hexDigit(s[pos + 3]);
          if (h0 < 0 || h1 < 0 || h2 < 0 || h3 < 0) return false;
          uint16_t cp = static_cast<uint16_t>((h0 << 12) | (h1 << 8) | (h2 << 4) | h3);
          appendUtf8(out, cp);
          pos += 4;
          break;
        }
        default:
          out += esc;
          break;
      }
    } else {
      out += c;
    }
  }
  return false;
}

inline bool skipValue(const String& s, int& pos) {
  skipWs(s, pos);
  int len = s.length();
  if (pos >= len) return false;

  char c = s[pos];
  if (c == '"') {
    String dummy;
    return parseString(s, pos, dummy);
  }
  if (c == '{' || c == '[') {
    char openCh = c;
    char closeCh = (c == '{') ? '}' : ']';
    int depth = 0;
    while (pos < len) {
      char ch = s[pos];
      if (ch == '"') {
        String dummy;
        if (!parseString(s, pos, dummy)) return false;
        continue;
      }
      if (ch == openCh) {
        depth++;
      } else if (ch == closeCh) {
        depth--;
        pos++;
        if (depth == 0) return true;
        continue;
      }
      pos++;
    }
    return false;
  }

  // Nombre, booléen ou null
  int start = pos;
  while (pos < len) {
    char ch = s[pos];
    if (ch == ',' || ch == '}' || ch == ']' || ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n') {
      break;
    }
    pos++;
  }
  return pos > start;
}

inline bool extractRawField(const String& objJson, const char* key, String& outRaw) {
  int pos = 0;
  int len = objJson.length();
  skipWs(objJson, pos);
  if (pos >= len || objJson[pos] != '{') return false;
  pos++; // consomme '{'

  while (pos < len) {
    skipWs(objJson, pos);
    if (pos >= len) return false;
    if (objJson[pos] == '}') return false;

    String curKey;
    if (!parseString(objJson, pos, curKey)) return false;

    skipWs(objJson, pos);
    if (pos >= len || objJson[pos] != ':') return false;
    pos++; // consomme ':'

    skipWs(objJson, pos);
    int valStart = pos;
    if (!skipValue(objJson, pos)) return false;
    int valEnd = pos;

    if (curKey.equals(key)) {
      outRaw = objJson.substring(valStart, valEnd);
      outRaw.trim();
      return true;
    }

    skipWs(objJson, pos);
    if (pos < len && objJson[pos] == ',') {
      pos++;
    } else if (pos < len && objJson[pos] == '}') {
      return false;
    } else {
      return false;
    }
  }
  return false;
}

inline bool getString(const String& objJson, const char* key, String& out) {
  String raw;
  if (!extractRawField(objJson, key, raw)) return false;
  if (raw == "null") {
    out = "";
    return true;
  }
  int pos = 0;
  return parseString(raw, pos, out);
}

inline bool getBool(const String& objJson, const char* key, bool& out) {
  String raw;
  if (!extractRawField(objJson, key, raw)) return false;
  if (raw == "true") {
    out = true;
    return true;
  }
  if (raw == "false") {
    out = false;
    return true;
  }
  return false;
}

inline bool getInt(const String& objJson, const char* key, int& out) {
  String raw;
  if (!extractRawField(objJson, key, raw)) return false;
  if (raw.length() == 0 || raw == "null") return false;
  char* endPtr = nullptr;
  double v = strtod(raw.c_str(), &endPtr);
  if (endPtr == raw.c_str()) return false;
  out = static_cast<int>(lround(v));
  return true;
}

inline bool getDouble(const String& objJson, const char* key, double& out) {
  String raw;
  if (!extractRawField(objJson, key, raw)) return false;
  if (raw.length() == 0 || raw == "null") return false;
  char* endPtr = nullptr;
  double v = strtod(raw.c_str(), &endPtr);
  if (endPtr == raw.c_str() || isnan(v) || isinf(v)) return false;
  out = v;
  return true;
}

inline bool getArrayRaw(const String& objJson, const char* key, String& outArray) {
  String raw;
  if (!extractRawField(objJson, key, raw)) return false;
  if (raw.length() < 2 || raw[0] != '[' || raw[raw.length() - 1] != ']') return false;
  outArray = raw;
  return true;
}

// Itère les éléments d'un tableau JSON "[elem1, elem2, ...]"
// Initialiser pos = 0 avant le premier appel.
inline bool nextArrayElement(const String& arrayJson, int& pos, String& outElem) {
  int len = arrayJson.length();
  if (pos == 0) {
    skipWs(arrayJson, pos);
    if (pos >= len || arrayJson[pos] != '[') return false;
    pos++; // consomme '['
  }
  skipWs(arrayJson, pos);
  if (pos >= len || arrayJson[pos] == ']') return false;

  int elemStart = pos;
  if (!skipValue(arrayJson, pos)) return false;
  int elemEnd = pos;
  outElem = arrayJson.substring(elemStart, elemEnd);
  outElem.trim();

  skipWs(arrayJson, pos);
  if (pos < len && arrayJson[pos] == ',') {
    pos++;
  }
  return true;
}

} // namespace VoletJson

// ============================================================================
// 2. STRUCTURE D'UNE RÈGLE DE PROGRAMMATION
// ============================================================================
struct ScheduleRule {
  String id;
  String name;
  bool enabled;
  String action;    // "open", "close", "position"
  int position;     // 0..100
  String trigger;   // "fixed", "sunrise", "sunset"
  int hour;         // 0..23
  int minute;       // 0..59
  int offsetMin;    // -120..+120
  String minTime;   // "" ou "HH:MM"
  String maxTime;   // "" ou "HH:MM"
  uint8_t daysMask; // bit d = (1 << d), 0=Dimanche .. 6=Samedi
};

// ============================================================================
// 3. PLANIFICATEUR SOLAIRE NOAA + HORAIRES PERSISTÉS EN NVS
// ============================================================================
class SolarScheduler {
public:
  static constexpr int MAX_RULES = 16;
  static constexpr const char* NVS_NAMESPACE = "volet_sched";

  void begin(VoletConfig* cfg) {
    _cfg = cfg;
    _lastCheckedMinuteKey = -1;
    if (!loadFromNvs()) {
      initDefaultRules();
      saveToNvs();
      voletLog("info", "Planificateur solaire initialisé avec les 3 règles par défaut (API_SPEC).");
    } else {
      voletLogf("info", "Planificateur chargé depuis NVS : %d règle(s), vacances=%s",
                _ruleCount, _vacationMode ? "oui" : "non");
    }
  }

  // Calcul astronomique NOAA (équation du temps, déclinaison solaire, zénith 90.833°)
  void computeSolarTimes(int year, int month, int day,
                         double lat, double lon, int tzOffsetMin,
                         int& sunriseMin, int& sunsetMin) const {
    constexpr double kDegToRad = 0.01745329251994329577;
    constexpr double kRadToDeg = 57.29577951308232087680;

    // 1. Jour Julien à midi local
    int y = year;
    int m = month;
    if (m <= 2) {
      y -= 1;
      m += 12;
    }
    int A = y / 100;
    int B = 2 - A + (A / 4);
    double jd0Utc = floor(365.25 * (y + 4716))
                  + floor(30.6001 * (m + 1))
                  + day + B - 1524.5;
    double jdLocalNoon = jd0Utc + 0.5 - (static_cast<double>(tzOffsetMin) / 1440.0);

    // 2. Siècle Julien depuis J2000.0
    double T = (jdLocalNoon - 2451545.0) / 36525.0;

    // 3. Longitude géométrique moyenne du Soleil (degrés)
    double L0 = fmod(280.46646 + T * (36000.76983 + T * 0.0003032), 360.0);
    if (L0 < 0.0) L0 += 360.0;

    // 4. Anomalie moyenne géométrique du Soleil (degrés)
    double M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    double mRad = M * kDegToRad;

    // 5. Excentricité de l'orbite terrestre
    double e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

    // 6. Équation du centre solaire (degrés)
    double C = sin(mRad) * (1.914602 - T * (0.004817 + 0.000014 * T))
             + sin(2.0 * mRad) * (0.019993 - 0.000101 * T)
             + sin(3.0 * mRad) * 0.000289;

    // 7. Longitude vraie et apparente du Soleil
    double trueLon = L0 + C;
    double omega = 125.04 - 1934.136 * T;
    double lambda = trueLon - 0.00569 - 0.00478 * sin(omega * kDegToRad);

    // 8. Obliquité moyenne et corrigée de l'écliptique
    double meanObliq = 23.0 + (26.0 + ((21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60.0)) / 60.0;
    double obliqCorr = meanObliq + 0.00256 * cos(omega * kDegToRad);
    double obliqRad = obliqCorr * kDegToRad;

    // 9. Déclinaison solaire (radians)
    double declRad = asin(sin(obliqRad) * sin(lambda * kDegToRad));

    // 10. Équation du temps (minutes)
    double varY = tan(obliqRad / 2.0);
    varY = varY * varY;
    double l0Rad = L0 * kDegToRad;
    double eqTime = 4.0 * kRadToDeg * (
      varY * sin(2.0 * l0Rad)
      - 2.0 * e * sin(mRad)
      + 4.0 * e * varY * sin(mRad) * cos(2.0 * l0Rad)
      - 0.5 * varY * varY * sin(4.0 * l0Rad)
      - 1.25 * e * e * sin(2.0 * mRad)
    );

    // 11. Angle horaire pour un zénith de 90.833° (réfraction atmosphérique + rayon solaire)
    double latRad = lat * kDegToRad;
    double zenithRad = 90.833 * kDegToRad;
    double cosHA = (cos(zenithRad) / (cos(latRad) * cos(declRad))) - (tan(latRad) * tan(declRad));

    // 12. Midi solaire (en minutes depuis minuit local)
    double solarNoon = 720.0 - 4.0 * lon - eqTime + static_cast<double>(tzOffsetMin);

    if (cosHA > 1.0) {
      // Nuit polaire
      sunriseMin = 12 * 60;
      sunsetMin  = 12 * 60;
      return;
    }
    if (cosHA < -1.0) {
      // Soleil de minuit
      sunriseMin = 0;
      sunsetMin  = 1439;
      return;
    }

    double haDeg = acos(cosHA) * kRadToDeg;
    int sr = static_cast<int>(lround(solarNoon - 4.0 * haDeg));
    int ss = static_cast<int>(lround(solarNoon + 4.0 * haDeg));

    sunriseMin = clampMinutes(sr);
    sunsetMin  = clampMinutes(ss);
  }

  void getTodaySolarStrings(String& sunriseStr, String& sunsetStr) const {
    double lat = _cfg ? _cfg->latitude : 46.5197;
    double lon = _cfg ? _cfg->longitude : 6.5660;

    int year = 2026;
    int month = 12;
    int day = 19;
    int tzOff = 60; // CET par défaut si NTP non synchronisé

    time_t now = time(nullptr);
    if (now > 1700000000) {
      struct tm localTm;
      localtime_r(&now, &localTm);
      year  = localTm.tm_year + 1900;
      month = localTm.tm_mon + 1;
      day   = localTm.tm_mday;
      tzOff = getTzOffsetMinutes(now);
    }

    int sunriseMin = 480;
    int sunsetMin  = 1020;
    computeSolarTimes(year, month, day, lat, lon, tzOff, sunriseMin, sunsetMin);

    sunriseStr = formatMinutesHHMM(sunriseMin);
    sunsetStr  = formatMinutesHHMM(sunsetMin);
  }

  int computeRuleMinuteForDay(const ScheduleRule& r, int sunriseMin, int sunsetMin) const {
    int minuteOfDay = 0;
    if (r.trigger == "sunrise") {
      minuteOfDay = sunriseMin + r.offsetMin;
    } else if (r.trigger == "sunset") {
      minuteOfDay = sunsetMin + r.offsetMin;
    } else {
      minuteOfDay = r.hour * 60 + r.minute;
    }

    int minBound = parseHHMM(r.minTime);
    int maxBound = parseHHMM(r.maxTime);
    if (minBound >= 0 && maxBound >= 0 && minBound > maxBound) {
      // Bornes inversées : on ignore le bornage incohérent
      minBound = -1;
      maxBound = -1;
    }
    if (minBound >= 0 && minuteOfDay < minBound) {
      minuteOfDay = minBound;
    }
    if (maxBound >= 0 && minuteOfDay > maxBound) {
      minuteOfDay = maxBound;
    }

    return clampMinutes(minuteOfDay);
  }

  bool checkAndGetDueAction(String& outAction, int& outPosition, String& outRuleName) {
    time_t now = time(nullptr);
    if (now <= 1700000000) {
      return false; // NTP non synchronisé
    }
    if (_vacationMode || _ruleCount == 0) {
      return false;
    }

    struct tm localTm;
    localtime_r(&now, &localTm);

    int minuteKey = (localTm.tm_year * 400 + localTm.tm_yday) * 1440
                  + (localTm.tm_hour * 60 + localTm.tm_min);
    if (minuteKey == _lastCheckedMinuteKey) {
      return false; // Déjà évalué durant cette minute
    }
    _lastCheckedMinuteKey = minuteKey;

    double lat = _cfg ? _cfg->latitude : 46.5197;
    double lon = _cfg ? _cfg->longitude : 6.5660;
    int tzOff  = getTzOffsetMinutes(now);

    int sunriseMin = 480;
    int sunsetMin  = 1020;
    computeSolarTimes(localTm.tm_year + 1900, localTm.tm_mon + 1, localTm.tm_mday,
                      lat, lon, tzOff, sunriseMin, sunsetMin);

    uint8_t todayBit = static_cast<uint8_t>(1u << localTm.tm_wday);
    int nowMin = localTm.tm_hour * 60 + localTm.tm_min;

    for (int i = 0; i < _ruleCount; ++i) {
      const ScheduleRule& r = _rules[i];
      if (!r.enabled) continue;
      if ((r.daysMask & todayBit) == 0) continue;

      int ruleMin = computeRuleMinuteForDay(r, sunriseMin, sunsetMin);
      if (ruleMin == nowMin) {
        outAction   = r.action;
        outPosition = constrain(r.position, 0, 100);
        outRuleName = r.name;
        voletLogf("info", "Horaire déclenché : \"%s\" (%s, pos=%d%% à %s)",
                  r.name.c_str(), r.action.c_str(), outPosition,
                  formatMinutesHHMM(ruleMin).c_str());
        return true;
      }
    }
    return false;
  }

  String getSchedulesJson() const {
    String json;
    json.reserve(_ruleCount * 220 + 64);
    json = "{\"vacationMode\":";
    json += _vacationMode ? "true" : "false";
    json += ",\"schedules\":[";
    for (int i = 0; i < _ruleCount; ++i) {
      if (i > 0) json += ',';
      json += ruleToJson(_rules[i]);
    }
    json += "]}";
    return json;
  }

  bool updateFromJson(const String& jsonBody) {
    String trimmed = jsonBody;
    trimmed.trim();
    if (trimmed.length() < 2 || trimmed[0] != '{') {
      voletLog("warn", "POST /api/schedules : corps JSON invalide.");
      return false;
    }

    bool newVacation = _vacationMode;
    bool hasVacation = VoletJson::getBool(trimmed, "vacationMode", newVacation);

    String schedulesArr;
    bool hasSchedules = VoletJson::getArrayRaw(trimmed, "schedules", schedulesArr);

    if (!hasVacation && !hasSchedules) {
      voletLog("warn", "POST /api/schedules : ni vacationMode ni schedules trouvés.");
      return false;
    }

    if (hasSchedules) {
      ScheduleRule parsedRules[MAX_RULES];
      int parsedCount = 0;
      int pos = 0;
      String elem;

      while (parsedCount < MAX_RULES && VoletJson::nextArrayElement(schedulesArr, pos, elem)) {
        if (elem.length() < 2 || elem[0] != '{') {
          voletLog("warn", "POST /api/schedules : élément de règle non-objet ignoré.");
          continue;
        }
        ScheduleRule r;
        if (parseRuleObject(elem, parsedCount + 1, r)) {
          parsedRules[parsedCount++] = r;
        }
      }

      _ruleCount = parsedCount;
      for (int i = 0; i < _ruleCount; ++i) {
        _rules[i] = parsedRules[i];
      }
    }

    if (hasVacation) {
      _vacationMode = newVacation;
    }

    saveToNvs();
    voletLogf("info", "Horaires mis à jour et sauvegardés : %d règle(s), vacances=%s",
              _ruleCount, _vacationMode ? "oui" : "non");
    return true;
  }

  String getNextScheduleJson() const {
    if (_vacationMode || _ruleCount == 0) {
      return "null";
    }

    time_t now = time(nullptr);
    if (now <= 1700000000) {
      return "null";
    }

    struct tm nowTm;
    localtime_r(&now, &nowTm);
    int nowMin = nowTm.tm_hour * 60 + nowTm.tm_min;

    double lat = _cfg ? _cfg->latitude : 46.5197;
    double lon = _cfg ? _cfg->longitude : 6.5660;

    // Recherche dans les 7 prochains jours (aujourd'hui inclus : dayOffset = 0..7)
    // Utilise midi local + mktime pour gérer proprement les jours DST de 23h/25h
    for (int dayOffset = 0; dayOffset <= 7; ++dayOffset) {
      struct tm dayTm = nowTm;
      dayTm.tm_hour  = 12;
      dayTm.tm_min   = 0;
      dayTm.tm_sec   = 0;
      dayTm.tm_mday += dayOffset;
      dayTm.tm_isdst = -1;
      time_t dayT = mktime(&dayTm);
      if (dayT == static_cast<time_t>(-1)) {
        continue;
      }
      localtime_r(&dayT, &dayTm);

      int tzOff = getTzOffsetMinutes(dayT);
      int sunriseMin = 480;
      int sunsetMin  = 1020;
      computeSolarTimes(dayTm.tm_year + 1900, dayTm.tm_mon + 1, dayTm.tm_mday,
                        lat, lon, tzOff, sunriseMin, sunsetMin);

      uint8_t dayBit = static_cast<uint8_t>(1u << dayTm.tm_wday);

      int bestIdx = -1;
      int bestMin = 10000;

      for (int i = 0; i < _ruleCount; ++i) {
        const ScheduleRule& r = _rules[i];
        if (!r.enabled) continue;
        if ((r.daysMask & dayBit) == 0) continue;

        int m = computeRuleMinuteForDay(r, sunriseMin, sunsetMin);
        if (dayOffset == 0 && m <= nowMin) continue;

        if (m < bestMin) {
          bestMin = m;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const ScheduleRule& best = _rules[bestIdx];
        String out = "{\"id\":\"";
        out += jsonEscape(best.id);
        out += "\",\"name\":\"";
        out += jsonEscape(best.name);
        out += "\",\"time\":\"";
        out += formatMinutesHHMM(bestMin);
        out += "\",\"action\":\"";
        out += jsonEscape(best.action);
        out += "\"}";
        return out;
      }
    }

    return "null";
  }

  bool isVacationMode() const {
    return _vacationMode;
  }

  int getRuleCount() const {
    return _ruleCount;
  }

  // Utilitaires statiques temps/format
  static int getTzOffsetMinutes(time_t t) {
    struct tm localTm;
    struct tm utcTm;
    localtime_r(&t, &localTm);
    gmtime_r(&t, &utcTm);

    int diffDays = localTm.tm_yday - utcTm.tm_yday;
    if (localTm.tm_year > utcTm.tm_year) {
      diffDays = 1;
    } else if (localTm.tm_year < utcTm.tm_year) {
      diffDays = -1;
    }
    int localMin = localTm.tm_hour * 60 + localTm.tm_min;
    int utcMin   = utcTm.tm_hour * 60 + utcTm.tm_min;
    return diffDays * 1440 + (localMin - utcMin);
  }

  static String formatMinutesHHMM(int totalMin) {
    int clamped = clampMinutes(totalMin);
    int h = clamped / 60;
    int m = clamped % 60;
    char buf[8];
    snprintf(buf, sizeof(buf), "%02d:%02d", h, m);
    return String(buf);
  }

  static int parseHHMM(const String& s) {
    if (s.length() < 4) return -1;
    int colon = s.indexOf(':');
    if (colon <= 0 || colon >= static_cast<int>(s.length()) - 1) return -1;
    int h = s.substring(0, colon).toInt();
    int m = s.substring(colon + 1).toInt();
    if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
    return h * 60 + m;
  }

private:
  VoletConfig* _cfg = nullptr;
  ScheduleRule _rules[MAX_RULES];
  int _ruleCount = 0;
  bool _vacationMode = false;
  int _lastCheckedMinuteKey = -1;

  static int clampMinutes(int m) {
    if (m < 0) return 0;
    if (m > 1439) return 1439;
    return m;
  }

  void initDefaultRules() {
    _vacationMode = false;
    _ruleCount = 3;

    // Règle 1 : Ouverture semaine à 07:30 (Lun-Ven)
    _rules[0].id        = "sch_1";
    _rules[0].name      = "Ouverture semaine";
    _rules[0].enabled   = true;
    _rules[0].action    = "open";
    _rules[0].position  = 100;
    _rules[0].trigger   = "fixed";
    _rules[0].hour      = 7;
    _rules[0].minute    = 30;
    _rules[0].offsetMin = 0;
    _rules[0].minTime   = "06:30";
    _rules[0].maxTime   = "09:30";
    _rules[0].daysMask  = (1u << 1) | (1u << 2) | (1u << 3) | (1u << 4) | (1u << 5);

    // Règle 2 : Ouverture week-end au lever du soleil + 30 min (Sam-Dim)
    _rules[1].id        = "sch_2";
    _rules[1].name      = "Ouverture week-end";
    _rules[1].enabled   = true;
    _rules[1].action    = "open";
    _rules[1].position  = 100;
    _rules[1].trigger   = "sunrise";
    _rules[1].hour      = 9;
    _rules[1].minute    = 30;
    _rules[1].offsetMin = 30;
    _rules[1].minTime   = "08:30";
    _rules[1].maxTime   = "10:00";
    _rules[1].daysMask  = (1u << 6) | (1u << 0);

    // Règle 3 : Fermeture au coucher du soleil + 15 min (Tous les jours)
    _rules[2].id        = "sch_3";
    _rules[2].name      = "Fermeture coucher du soleil";
    _rules[2].enabled   = true;
    _rules[2].action    = "close";
    _rules[2].position  = 0;
    _rules[2].trigger   = "sunset";
    _rules[2].hour      = 19;
    _rules[2].minute    = 0;
    _rules[2].offsetMin = 15;
    _rules[2].minTime   = "17:00";
    _rules[2].maxTime   = "22:00";
    _rules[2].daysMask  = 0x7F; // Dim..Sam (bits 0..6)
  }

  static String ruleToJson(const ScheduleRule& r) {
    String s;
    s.reserve(200);
    s += "{\"id\":\"";
    s += jsonEscape(r.id);
    s += "\",\"name\":\"";
    s += jsonEscape(r.name);
    s += "\",\"enabled\":";
    s += r.enabled ? "true" : "false";
    s += ",\"action\":\"";
    s += jsonEscape(r.action);
    s += "\",\"position\":";
    s += String(r.position);
    s += ",\"trigger\":\"";
    s += jsonEscape(r.trigger);
    s += "\",\"hour\":";
    s += String(r.hour);
    s += ",\"minute\":";
    s += String(r.minute);
    s += ",\"offsetMin\":";
    s += String(r.offsetMin);
    s += ",\"minTime\":\"";
    s += jsonEscape(r.minTime);
    s += "\",\"maxTime\":\"";
    s += jsonEscape(r.maxTime);
    s += "\",\"days\":[";

    bool firstDay = true;
    for (int d = 0; d < 7; ++d) {
      if (r.daysMask & (1u << d)) {
        if (!firstDay) s += ',';
        s += String(d);
        firstDay = false;
      }
    }
    s += "]}";
    return s;
  }

  static bool parseRuleObject(const String& objJson, int defaultIdx, ScheduleRule& out) {
    out.id        = "sch_" + String(defaultIdx);
    out.name      = "Horaire " + String(defaultIdx);
    out.enabled   = true;
    out.action    = "open";
    out.position  = 100;
    out.trigger   = "fixed";
    out.hour      = 8;
    out.minute    = 0;
    out.offsetMin = 0;
    out.minTime   = "";
    out.maxTime   = "";
    out.daysMask  = 0x7F;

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
    if (VoletJson::getString(objJson, "action", tmpStr)) {
      if (tmpStr == "open" || tmpStr == "close" || tmpStr == "position") {
        out.action = tmpStr;
      }
    }
    if (VoletJson::getInt(objJson, "position", tmpInt)) {
      out.position = constrain(tmpInt, 0, 100);
    } else {
      out.position = (out.action == "close") ? 0 : 100;
    }
    if (VoletJson::getString(objJson, "trigger", tmpStr)) {
      if (tmpStr == "fixed" || tmpStr == "sunrise" || tmpStr == "sunset") {
        out.trigger = tmpStr;
      }
    }
    if (VoletJson::getInt(objJson, "hour", tmpInt)) {
      out.hour = constrain(tmpInt, 0, 23);
    }
    if (VoletJson::getInt(objJson, "minute", tmpInt)) {
      out.minute = constrain(tmpInt, 0, 59);
    }
    if (VoletJson::getInt(objJson, "offsetMin", tmpInt)) {
      out.offsetMin = constrain(tmpInt, -120, 120);
    }
    if (VoletJson::getString(objJson, "minTime", tmpStr)) {
      out.minTime = (parseHHMM(tmpStr) >= 0) ? tmpStr : "";
    }
    if (VoletJson::getString(objJson, "maxTime", tmpStr)) {
      out.maxTime = (parseHHMM(tmpStr) >= 0) ? tmpStr : "";
    }

    String daysArr;
    if (VoletJson::getArrayRaw(objJson, "days", daysArr)) {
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
    } else if (VoletJson::getInt(objJson, "daysMask", tmpInt)) {
      out.daysMask = static_cast<uint8_t>(tmpInt & 0x7F);
    }

    return true;
  }

  bool loadFromNvs() {
    Preferences prefs;
    if (!prefs.begin(NVS_NAMESPACE, true)) {
      return false;
    }
    bool initialized = prefs.getBool("init", false);
    if (!initialized) {
      prefs.end();
      return false;
    }

    _vacationMode = prefs.getBool("vac", false);
    int cnt = prefs.getInt("cnt", 0);
    if (cnt < 0) cnt = 0;
    if (cnt > MAX_RULES) cnt = MAX_RULES;

    _ruleCount = 0;
    for (int i = 0; i < cnt; ++i) {
      String key = "r" + String(i);
      String rawRule = prefs.getString(key.c_str(), "");
      if (rawRule.length() >= 2 && rawRule[0] == '{') {
        ScheduleRule r;
        if (parseRuleObject(rawRule, _ruleCount + 1, r)) {
          _rules[_ruleCount++] = r;
        }
      }
    }
    prefs.end();
    return true;
  }

  bool saveToNvs() const {
    Preferences prefs;
    if (!prefs.begin(NVS_NAMESPACE, false)) {
      voletLog("error", "Impossible d'ouvrir le namespace NVS volet_sched en écriture.");
      return false;
    }

    prefs.putBool("init", true);
    prefs.putBool("vac", _vacationMode);
    prefs.putInt("cnt", _ruleCount);

    for (int i = 0; i < _ruleCount; ++i) {
      String key = "r" + String(i);
      prefs.putString(key.c_str(), ruleToJson(_rules[i]));
    }
    // Nettoie les anciens emplacements non utilisés
    for (int i = _ruleCount; i < MAX_RULES; ++i) {
      String key = "r" + String(i);
      if (prefs.isKey(key.c_str())) {
        prefs.remove(key.c_str());
      }
    }

    prefs.end();
    return true;
  }
};
