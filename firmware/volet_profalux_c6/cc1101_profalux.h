#pragma once

#include <Arduino.h>
#include <SPI.h>
#include <Preferences.h>
#include <driver/rmt_tx.h>
#include <driver/rmt_encoder.h>
#include "config.h"

// ============================================================================
// PILOTE CC1101 868.425 MHz — PROFALUX KEELOQ (0x067) SUR ESP32-C6 SUPERMINI
// - Câblage SPI (ESP32-C6 SuperMini 18 broches) :
//     SCK  = GPIO 18   |  MISO = GPIO 19  |  MOSI = GPIO 22
//     CSN  = GPIO 5    |  GDO0 = GPIO 4   |  VCC  = 3V3 (jamais 5V !)
// - Détection automatique au démarrage (PARTNUM 0x00 / VERSION 0x04 ou 0x14).
//   Si le module n'est pas encore branché, l'ESP32-C6 continue de fonctionner
//   normalement pour le Volet Salon (Zigbee 3.0) sans aucune erreur.
// - Protocole Profalux 868.425 MHz OOK + KeeLoq 528 tours (compteur roulant
//   persisté en NVS avant chaque émission).
// ============================================================================

#define CC1101_PIN_SCK   18
#define CC1101_PIN_MISO  19
#define CC1101_PIN_MOSI  22
#define CC1101_PIN_CS    5
#define CC1101_PIN_GDO0  4

// Boutons Profalux 0x067
#define PFX868_BTN_UP     0x2
#define PFX868_BTN_STOP   0x4
#define PFX868_BTN_LEARN  0x5
#define PFX868_BTN_DOWN   0x8

#define PFX868_MAX_SHUTTERS 6

struct Pfx868Shutter {
  char     id[24];
  uint32_t serial;       // 28-bit ((slot+1) << 12) | 0x067
  uint16_t counter;      // compteur roulant KeeLoq persisté en NVS
  bool     enrolled;     // true après au moins un enrôlement ou commande confirmée
  float    pos;          // position estimée 0..100
  int      targetPos;    // position cible 0..100
  uint8_t  travelSec;    // durée de course complète (s)
  bool     moving;
  uint32_t remoteSerial; // n° de série 28-bit de la télécommande murale physique (écoute RX)
};

namespace Pfx868RxIsr {
  static volatile uint32_t g_lastEdgeUs = 0;
  static volatile uint32_t g_highUs     = 0;
  static volatile int      g_bitIdx     = -1;
  static volatile uint64_t g_bitsLo     = 0;
  static volatile uint8_t  g_bitsHi     = 0;
  static volatile bool     g_hasFrame   = false;
  static volatile uint32_t g_rxSerial   = 0;
  static volatile uint8_t  g_rxBtn      = 0;

  static inline uint8_t rev4Isr(uint8_t b) {
    return (uint8_t)(((b & 1) << 3) | ((b & 2) << 1) | ((b & 4) >> 1) | ((b & 8) >> 3));
  }

  static void IRAM_ATTR onGdo0Change() {
    uint32_t now = micros();
    uint32_t dur = now - g_lastEdgeUs;
    g_lastEdgeUs = now;
    int level = digitalRead(CC1101_PIN_GDO0);

    // Front montant (fin d'un état BAS)
    if (level == HIGH) {
      // Détection du header LOW de ~10*te (2000..8500 us)
      if (dur >= 2000 && dur <= 8500) {
        g_bitIdx = 0;
        g_bitsLo = 0;
        g_bitsHi = 0;
        g_highUs = 0;
        return;
      }
      if (g_bitIdx >= 0 && g_bitIdx < 66) {
        uint32_t hi = g_highUs;
        uint32_t lo = dur;
        uint32_t sum = hi + lo;
        if (hi >= 150 && hi <= 1600 && lo >= 150 && lo <= 1600 && sum >= 650 && sum <= 2400) {
          uint8_t bit = (hi < lo) ? 1 : 0; // PWM Profalux : '1' = short HIGH + long LOW
          if (g_bitIdx < 64) {
            if (bit) g_bitsLo |= (1ULL << (63 - g_bitIdx));
          } else {
            if (bit) g_bitsHi |= (uint8_t)(1u << (65 - g_bitIdx));
          }
          g_bitIdx++;
          if (g_bitIdx == 66) {
            // Bits 32..59 = serial 28-bit inversé ; bits 60..63 = rev4(button)
            uint32_t low32 = (uint32_t)(g_bitsLo & 0xFFFFFFFFULL);
            uint32_t sr = (low32 >> 4) & 0x0FFFFFFFu;
            uint32_t serial = 0;
            for (int k = 0; k < 28; ++k) {
              if ((sr >> (27 - k)) & 1u) serial |= (1u << k);
            }
            uint8_t btn = rev4Isr((uint8_t)(low32 & 0x0Fu));
            if (serial != 0 && (btn == PFX868_BTN_UP || btn == PFX868_BTN_DOWN || btn == PFX868_BTN_STOP)) {
              g_rxSerial = serial;
              g_rxBtn = btn;
              g_hasFrame = true;
            }
            g_bitIdx = -1;
          }
        } else {
          g_bitIdx = -1;
        }
      }
    } else {
      // Front descendant (fin d'un état HAUT)
      g_highUs = dur;
    }
  }
}

class CC1101Profalux868 {
public:
  bool begin() {
    initDefaultShutters();
    loadStateFromNvs();

    pinMode(CC1101_PIN_CS, OUTPUT);
    digitalWrite(CC1101_PIN_CS, HIGH);
    pinMode(CC1101_PIN_GDO0, OUTPUT);
    digitalWrite(CC1101_PIN_GDO0, LOW);

    _spi.begin(CC1101_PIN_SCK, CC1101_PIN_MISO, CC1101_PIN_MOSI, -1);

    // Reset logiciel CC1101
    strobe(0x30); // SRES
    delay(15);

    _partnum = readStatusReg(0x30); // PARTNUM (attendu: 0x00)
    _version = readStatusReg(0x31); // VERSION (attendu: 0x04 ou 0x14)

    if (_partnum == 0x00 && (_version == 0x04 || _version == 0x14 || _version == 0x07)) {
      applyProfaluxOokConfig();
      _detected = true;
      startRxListener();
      voletLogf("info", "CC1101 868.425 MHz détecté ! PARTNUM=0x%02X VERSION=0x%02X (3 volets prêts + écoute RX)",
                _partnum, _version);
    } else {
      _detected = false;
      voletLogf("info", "CC1101 non détecté (PARTNUM=0x%02X VERSION=0x%02X) — mode Zigbee seul actif.",
                _partnum, _version);
    }
    return _detected;
  }

  bool     isDetected() const { return _detected; }
  uint8_t  getPartnum() const { return _partnum; }
  uint8_t  getVersion() const { return _version; }
  uint32_t getFreqKhz() const { return _freqKhz; }
  int      getShutterCount() const { return _shutterCount; }
  uint32_t getStateVersion() const { return _stateVersion; }

  void startRxListener() {
    if (!_detected || _rxActive) return;
    Pfx868RxIsr::g_bitIdx = -1;
    Pfx868RxIsr::g_hasFrame = false;
    pinMode(CC1101_PIN_GDO0, INPUT);
    strobe(0x36); // SIDLE
    strobe(0x34); // SRX
    attachInterrupt(digitalPinToInterrupt(CC1101_PIN_GDO0), Pfx868RxIsr::onGdo0Change, CHANGE);
    _rxActive = true;
  }

  void stopRxListener() {
    if (!_rxActive) return;
    detachInterrupt(digitalPinToInterrupt(CC1101_PIN_GDO0));
    strobe(0x36); // SIDLE
    pinMode(CC1101_PIN_GDO0, OUTPUT);
    digitalWrite(CC1101_PIN_GDO0, LOW);
    _rxActive = false;
  }

  bool bindPhysicalRemote(const String& id, uint32_t remoteSerial) {
    int idx = findShutterIndex(id);
    if (idx < 0) return false;
    uint32_t ser = (remoteSerial != 0) ? remoteSerial : _lastRxSerial;
    if (ser == 0) return false;
    _shutters[idx].remoteSerial = ser;
    saveShutterNvs(idx);
    _stateVersion++;
    voletLogf("info", "Télécommande physique 0x%07X associée au volet %s", (unsigned)ser, _shutters[idx].id);
    return true;
  }

  bool setShutterPosition(const String& id, int pos) {
    int idx = findShutterIndex(id);
    if (idx < 0) return false;
    int p = constrain(pos, 0, 100);
    _shutters[idx].pos = (float)p;
    _shutters[idx].targetPos = p;
    _shutters[idx].moving = false;
    saveShutterNvs(idx);
    _stateVersion++;
    return true;
  }

  void loop() {
    unsigned long now = millis();

    // 1. Animation temps réel des volets 868 MHz selon leur vraie durée de course
    if (_lastLoopMs == 0) _lastLoopMs = now;
    float dt = (float)(now - _lastLoopMs) / 1000.0f;
    if (dt >= 0.15f) {
      _lastLoopMs = now;
      if (dt > 1.5f) dt = 1.5f;
      for (int i = 0; i < _shutterCount; ++i) {
        Pfx868Shutter& sh = _shutters[i];
        if (!sh.moving) continue;
        float speed = 100.0f / (float)(sh.travelSec > 0 ? sh.travelSec : 25);
        float diff = (float)sh.targetPos - sh.pos;
        float step = speed * dt;
        if (fabsf(diff) <= step) {
          sh.pos = (float)sh.targetPos;
          sh.moving = false;
          saveShutterNvs(i);
          _stateVersion++;
        } else {
          sh.pos += (diff > 0 ? step : -step);
        }
      }
    }

    // 2. Décodage des trames de télécommandes physiques Profalux 868 MHz
    if (_detected && Pfx868RxIsr::g_hasFrame) {
      uint32_t ser = Pfx868RxIsr::g_rxSerial;
      uint8_t  btn = Pfx868RxIsr::g_rxBtn;
      Pfx868RxIsr::g_hasFrame = false;

      // Ignorer nos propres numéros de série virtuels et les répétitions < 700ms
      bool isOwn = false;
      for (int i = 0; i < _shutterCount; ++i) {
        if (_shutters[i].serial == ser) { isOwn = true; break; }
      }
      if (!isOwn && (ser != _lastRxSerial || btn != _lastRxBtn || (now - _lastRxMs) > 700UL)) {
        _lastRxSerial = ser;
        _lastRxBtn = btn;
        _lastRxMs = now;
        const char* btnName = (btn == PFX868_BTN_UP) ? "up" : (btn == PFX868_BTN_DOWN) ? "down" : "stop";
        voletLogf("info", "CC1101 RX 868 MHz : télécommande 0x%07X (%s)", (unsigned)ser, btnName);

        for (int i = 0; i < _shutterCount; ++i) {
          if (_shutters[i].remoteSerial == ser) {
            applyTargetFromBtn(_shutters[i], btn);
            saveShutterNvs(i);
            _stateVersion++;
            voletLogf("info", "Sync télécommande physique -> %s (%s)", _shutters[i].id, btnName);
          }
        }
      }
    }
  }

  String getShuttersStateJson() const {
    String json = "[";
    for (int i = 0; i < _shutterCount; ++i) {
      if (i > 0) json += ",";
      char rHex[16];
      snprintf(rHex, sizeof(rHex), "0x%07X", (unsigned)_shutters[i].remoteSerial);
      json += "{\"id\":\""; json += jsonEscape(String(_shutters[i].id));
      json += "\",\"pos\":"; json += String((int)roundf(_shutters[i].pos));
      json += ",\"target\":"; json += String(_shutters[i].targetPos);
      json += ",\"moving\":"; json += _shutters[i].moving ? "true" : "false";
      json += ",\"remoteSerial\":\""; json += rHex;
      json += "\"}";
    }
    json += "]";
    return json;
  }

  String getLastRxJson() const {
    if (_lastRxSerial == 0) return "null";
    char sHex[16];
    snprintf(sHex, sizeof(sHex), "0x%07X", (unsigned)_lastRxSerial);
    const char* btnName = (_lastRxBtn == PFX868_BTN_UP) ? "up" : (_lastRxBtn == PFX868_BTN_DOWN) ? "down" : "stop";
    unsigned long ageSec = (millis() - _lastRxMs) / 1000UL;
    return String("{\"serial\":\"") + sHex + "\",\"cmd\":\"" + btnName + "\",\"ageSec\":" + String(ageSec) + "}";
  }

  bool setFreqKhz(uint32_t khz) {
    if (!_detected || khz < 300000 || khz > 928000) return false;
    uint32_t w = (uint32_t)(((uint64_t)khz * 65536ULL + 13000ULL) / 26000ULL);
    uint8_t f2 = (w >> 16) & 0xFF;
    uint8_t f1 = (w >> 8) & 0xFF;
    uint8_t f0 = w & 0xFF;
    strobe(0x36); // SIDLE
    writeRegVerified(0x0D, f2);
    writeRegVerified(0x0E, f1);
    writeRegVerified(0x0F, f0);
    _freqKhz = khz;
    voletLogf("info", "CC1101 fréquence réglée à %u kHz (FREQ=%02X %02X %02X)", (unsigned)khz, f2, f1, f0);
    return true;
  }

  // Diagnostic TX (MARCSTATE) + scan RSSI (dBm) sur 868.32..868.45 MHz pendant ~2.5s
  String runRfDiagnosticJson() {
    if (!_detected) return "{\"ok\":false,\"error\":\"CC1101 non détecté\"}";
    stopRxListener();

    // 1. Test passage en TX (MARCSTATE attendu = 0x13)
    strobe(0x36); // SIDLE
    strobe(0x35); // STX
    delayMicroseconds(1000);
    uint8_t marcTx = readStatusReg(0x35) & 0x1F;
    strobe(0x36); // SIDLE

    // 1b. Test fil jaune GDO0 (en RX, l'entrée GDO0 doit suivre le bruit/signal OOK)
    pinMode(CC1101_PIN_GDO0, INPUT);
    strobe(0x34); // SRX
    delayMicroseconds(1000);
    int gdo0Toggles = 0;
    int lastGdo = digitalRead(CC1101_PIN_GDO0);
    unsigned long gEnd = millis() + 250UL;
    while (millis() < gEnd) {
      int cur = digitalRead(CC1101_PIN_GDO0);
      if (cur != lastGdo) { gdo0Toggles++; lastGdo = cur; }
      delayMicroseconds(50);
    }
    strobe(0x36); // SIDLE
    pinMode(CC1101_PIN_GDO0, OUTPUT);
    digitalWrite(CC1101_PIN_GDO0, LOW);

    // 2. Scan RSSI sur les fréquences Profalux 868 MHz (reste en RX 350ms par canal)
    static const uint32_t freqs[] = { 868320, 868350, 868380, 868400, 868425, 868450 };
    const int nFreqs = (int)(sizeof(freqs) / sizeof(freqs[0]));
    uint32_t savedFreq = _freqKhz;

    String json = "{\"ok\":true,\"marcTx\":";
    json += String(marcTx);
    json += ",\"txOk\":";
    json += (marcTx == 0x13) ? "true" : "false";
    json += ",\"gdo0Toggles\":";
    json += String(gdo0Toggles);
    json += ",\"scan\":[";

    for (int i = 0; i < nFreqs; ++i) {
      setFreqKhz(freqs[i]);
      strobe(0x34); // SRX
      delayMicroseconds(1200);
      int bestDbm = -140;
      unsigned long tEnd = millis() + 350UL;
      while (millis() < tEnd) {
        uint8_t raw = readStatusReg(0x34); // RSSI
        int dbm = (raw >= 128) ? (((int)raw - 256) / 2 - 74) : ((int)raw / 2 - 74);
        if (dbm > bestDbm) bestDbm = dbm;
        delayMicroseconds(400);
      }
      strobe(0x36); // SIDLE
      if (i > 0) json += ",";
      json += "{\"khz\":"; json += String(freqs[i]);
      json += ",\"peakDbm\":"; json += String(bestDbm);
      json += "}";
    }
    json += "]}";

    setFreqKhz(savedFreq);
    startRxListener();
    return json;
  }

  const Pfx868Shutter* getShutter(int idx) const {
    if (idx < 0 || idx >= _shutterCount) return nullptr;
    return &_shutters[idx];
  }

  int findShutterIndex(const String& id) const {
    for (int i = 0; i < _shutterCount; ++i) {
      if (id.equalsIgnoreCase(_shutters[i].id)) return i;
    }
    return -1;
  }

  // Envoie "up" / "open", "down" / "close", "stop" à un volet par son ID
  bool sendCommand(const String& id, const String& cmd) {
    if (!_detected) {
      voletLog("warn", "CC1101 non branché : commande 868 MHz ignorée.");
      return false;
    }
    int idx = findShutterIndex(id);
    if (idx < 0) {
      voletLogf("warn", "Volet 868 MHz inconnu : %s", id.c_str());
      return false;
    }

    uint8_t btn = 0;
    String c = cmd;
    c.toLowerCase();
    if (c == "up" || c == "open") btn = PFX868_BTN_UP;
    else if (c == "down" || c == "close") btn = PFX868_BTN_DOWN;
    else if (c == "stop") btn = PFX868_BTN_STOP;
    else return false;

    Pfx868Shutter& sh = _shutters[idx];
    uint16_t cnt = sh.counter;
    sh.counter = (uint16_t)(cnt + 1);
    applyTargetFromBtn(sh, btn);
    saveShutterNvs(idx);
    _stateVersion++;

    char bits[68];
    if (!buildProfaluxFrame(sh.serial, btn, cnt, bits)) return false;

    txBurst(bits, 9);
    voletLogf("info", "CC1101 TX 868 MHz -> %s (%s) serial=0x%07X cnt=%u",
              sh.id, c.c_str(), (unsigned)sh.serial, (unsigned)cnt);
    return true;
  }

  // Enrôlement : émet la trame d'apprentissage (btn 0x5) tenue ~5 secondes
  bool emitLearn(const String& id) {
    if (!_detected) {
      voletLog("warn", "CC1101 non branché : enrôlement 868 MHz impossible.");
      return false;
    }
    int idx = findShutterIndex(id);
    if (idx < 0) return false;

    Pfx868Shutter& sh = _shutters[idx];
    if (sh.counter < 3) sh.counter = 3;
    uint16_t cnt = sh.counter;
    sh.counter = (uint16_t)(cnt + 1);
    sh.enrolled = true;
    saveShutterNvs(idx);

    char bits[68];
    if (!buildProfaluxFrame(sh.serial, PFX868_BTN_LEARN, cnt, bits)) return false;

    voletLogf("info", "CC1101 ENRÔLEMENT 868 MHz -> %s (serial=0x%07X cnt=%u, ~5s)...",
              sh.id, (unsigned)sh.serial, (unsigned)cnt);
    for (int r = 0; r < 5; ++r) {
      txBurst(bits, 9, r == 0);
      delay(15);
    }
    voletLogf("info", "CC1101 ENRÔLEMENT terminé pour %s.", sh.id);
    return true;
  }

  // Pilote tous les volets 868 MHz enrôlés (utilisé par les horaires solaires autonomes)
  void sendAllEnrolled(const String& cmd) {
    if (!_detected) return;
    for (int i = 0; i < _shutterCount; ++i) {
      if (_shutters[i].enrolled) {
        sendCommand(String(_shutters[i].id), cmd);
        delay(80);
      }
    }
  }

private:
  SPIClass      _spi = SPIClass(FSPI);
  bool          _detected = false;
  uint8_t       _partnum = 0xFF;
  uint8_t       _version = 0xFF;
  uint32_t      _freqKhz = 868425;
  uint32_t      _txTeUs  = 400; // Nominal HCS300 (plage 260-660 us)
  int           _shutterCount = 3;
  Pfx868Shutter _shutters[PFX868_MAX_SHUTTERS];
  bool          _rxActive = false;
  unsigned long _lastLoopMs = 0;
  uint32_t      _lastRxSerial = 0;
  uint8_t       _lastRxBtn = 0;
  unsigned long _lastRxMs = 0;
  volatile uint32_t _stateVersion = 0;

  static void applyTargetFromBtn(Pfx868Shutter& sh, uint8_t btn) {
    if (btn == PFX868_BTN_UP) {
      sh.targetPos = 100;
      sh.moving = ((int)roundf(sh.pos) != 100);
    } else if (btn == PFX868_BTN_DOWN) {
      sh.targetPos = 0;
      sh.moving = ((int)roundf(sh.pos) != 0);
    } else if (btn == PFX868_BTN_STOP) {
      sh.targetPos = (int)roundf(sh.pos);
      sh.moving = false;
    }
  }

  void initDefaultShutters() {
    memset(_shutters, 0, sizeof(_shutters));
    _shutterCount = 3;

    strncpy(_shutters[0].id, "Cuisine", sizeof(_shutters[0].id) - 1);
    _shutters[0].serial = (1u << 12) | 0x067u;
    _shutters[0].counter = 3;
    _shutters[0].pos = 100.0f;
    _shutters[0].targetPos = 100;
    _shutters[0].travelSec = 26;

    strncpy(_shutters[1].id, "AncienBureau", sizeof(_shutters[1].id) - 1);
    _shutters[1].serial = (2u << 12) | 0x067u;
    _shutters[1].counter = 3;
    _shutters[1].pos = 100.0f;
    _shutters[1].targetPos = 100;
    _shutters[1].travelSec = 24;

    strncpy(_shutters[2].id, "PieceDuFond", sizeof(_shutters[2].id) - 1);
    _shutters[2].serial = (3u << 12) | 0x067u;
    _shutters[2].counter = 3;
    _shutters[2].pos = 100.0f;
    _shutters[2].targetPos = 100;
    _shutters[2].travelSec = 24;
  }

  void loadStateFromNvs() {
    Preferences prefs;
    if (!prefs.begin("pfx868", true)) return;
    for (int i = 0; i < _shutterCount; ++i) {
      String kCnt = String("cnt_") + i;
      String kEnr = String("enr_") + i;
      String kPos = String("pos_") + i;
      String kRem = String("rser_") + i;
      _shutters[i].counter      = prefs.getUShort(kCnt.c_str(), 3);
      _shutters[i].enrolled     = prefs.getBool(kEnr.c_str(), false);
      int savedPos              = constrain(prefs.getInt(kPos.c_str(), 100), 0, 100);
      _shutters[i].pos          = (float)savedPos;
      _shutters[i].targetPos    = savedPos;
      _shutters[i].remoteSerial = prefs.getUInt(kRem.c_str(), 0);
    }
    prefs.end();
  }

  void saveShutterNvs(int idx) {
    if (idx < 0 || idx >= _shutterCount) return;
    Preferences prefs;
    if (!prefs.begin("pfx868", false)) return;
    String kCnt = String("cnt_") + idx;
    String kEnr = String("enr_") + idx;
    String kPos = String("pos_") + idx;
    String kRem = String("rser_") + idx;
    prefs.putUShort(kCnt.c_str(), _shutters[idx].counter);
    prefs.putBool(kEnr.c_str(), _shutters[idx].enrolled);
    prefs.putInt(kPos.c_str(), (int)roundf(_shutters[idx].pos));
    prefs.putUInt(kRem.c_str(), _shutters[idx].remoteSerial);
    prefs.end();
  }

  // ---- Bas niveau SPI CC1101 (1 MHz, mode 0) ----
  void strobe(uint8_t cmd) {
    _spi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
    digitalWrite(CC1101_PIN_CS, LOW);
    _spi.transfer(cmd);
    digitalWrite(CC1101_PIN_CS, HIGH);
    _spi.endTransaction();
  }

  uint8_t readReg(uint8_t addr) {
    _spi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
    digitalWrite(CC1101_PIN_CS, LOW);
    _spi.transfer(addr | 0x80);
    uint8_t v = _spi.transfer(0x00);
    digitalWrite(CC1101_PIN_CS, HIGH);
    _spi.endTransaction();
    return v;
  }

  uint8_t readStatusReg(uint8_t addr) {
    _spi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
    digitalWrite(CC1101_PIN_CS, LOW);
    _spi.transfer(addr | 0xC0); // READ + BURST pour registres de statut (0x30..0x3D)
    uint8_t v = _spi.transfer(0x00);
    digitalWrite(CC1101_PIN_CS, HIGH);
    _spi.endTransaction();
    return v;
  }

  void writeRegVerified(uint8_t addr, uint8_t val) {
    for (int attempt = 0; attempt < 5; ++attempt) {
      _spi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
      digitalWrite(CC1101_PIN_CS, LOW);
      _spi.transfer(addr);
      _spi.transfer(val);
      digitalWrite(CC1101_PIN_CS, HIGH);
      _spi.endTransaction();
      if (addr > 0x2E || readReg(addr) == val) return;
      delayMicroseconds(1000);
    }
  }

  void applyProfaluxOokConfig() {
    // Configuration SmartRF validée OpenProfalux : OOK 868.425 MHz mode série asynchrone GDO0
    static const struct { uint8_t reg, val; } regs[] = {
      { 0x00, 0x0D }, // IOCFG2
      { 0x02, 0x0D }, // IOCFG0 (Serial data sur GDO0)
      { 0x03, 0x47 }, // FIFOTHR
      { 0x06, 0xFF }, // PKTLEN
      { 0x08, 0x32 }, // PKTCTRL0 (Async serial, infinite packet)
      { 0x0D, 0x21 }, // FREQ2 (868.425 MHz @ 26 MHz crystal)
      { 0x0E, 0x66 }, // FREQ1
      { 0x0F, 0xA5 }, // FREQ0
      { 0x10, 0xC6 }, // MDMCFG4 (RX BW 102 kHz)
      { 0x11, 0x83 }, // MDMCFG3
      { 0x12, 0x30 }, // MDMCFG2 (OOK/ASK, no sync/preamble)
      { 0x13, 0x22 }, // MDMCFG1
      { 0x14, 0xF8 }, // MDMCFG0
      { 0x15, 0x15 }, // DEVIATN
      { 0x17, 0x3C }, // MCSM1
      { 0x18, 0x18 }, // MCSM0 (FS_AUTOCAL IDLE->TX/RX)
      { 0x19, 0x14 }, // FOCCFG
      { 0x20, 0xFB }, // WORCTRL
      { 0x21, 0xB6 }, // FREND1
      { 0x22, 0x11 }, // FREND0 (OOK utilise PATABLE[0] et [1])
      { 0x23, 0xE9 }, // FSCAL3
      { 0x24, 0x2A }, // FSCAL2
      { 0x25, 0x00 }, // FSCAL1
      { 0x26, 0x1F }, // FSCAL0
      { 0x2C, 0x81 }, // TEST2
      { 0x2D, 0x35 }, // TEST1
      { 0x2E, 0x09 }, // TEST0
    };
    strobe(0x36); // SIDLE
    for (size_t i = 0; i < sizeof(regs) / sizeof(regs[0]); ++i) {
      writeRegVerified(regs[i].reg, regs[i].val);
    }
    // PATABLE burst OOK : [0]=0x00 (OFF), [1]=0xC0 (+10 dBm ON)
    _spi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
    digitalWrite(CC1101_PIN_CS, LOW);
    _spi.transfer(0x3E | 0x40);
    _spi.transfer(0x00);
    _spi.transfer(0xC0);
    digitalWrite(CC1101_PIN_CS, HIGH);
    _spi.endTransaction();
  }

  // ---- KeeLoq 528 tours + table Profalux 0x067 (slots 0..9) ----
  static inline uint32_t klBit(uint64_t x, uint32_t n) { return (uint32_t)((x >> n) & 1ULL); }
  static inline uint32_t klG5(uint32_t x, uint32_t a, uint32_t b, uint32_t c, uint32_t d, uint32_t e) {
    return (klBit(x, a) << 0) | (klBit(x, b) << 1) | (klBit(x, c) << 2) | (klBit(x, d) << 3) | (klBit(x, e) << 4);
  }
  static uint32_t keeloqEncrypt(uint32_t data, uint64_t key) {
    uint32_t x = data;
    for (uint32_t r = 0; r < 528; ++r) {
      uint32_t nlf = klBit(0x3A5C742Eu, klG5(x, 1, 9, 20, 26, 31));
      uint32_t b = klBit(x, 0) ^ klBit(x, 16) ^ klBit(key, r & 63) ^ nlf;
      x = (x >> 1) | (b << 31);
    }
    return x;
  }

  static bool pfxKeyForSerial(uint32_t serial, uint64_t& outKey) {
    if ((serial & 0x3FFu) != 0x067u) return false;
    uint32_t idx = (serial >> 12) - 1u;
    static const uint64_t PFX_OBF[10] = {
      0xA4D87A18212ABBD3ULL, 0x66FC3402B786F87AULL, 0xE68DC12D255BC510ULL,
      0xE37208B6ED66811DULL, 0x86245395FFC36BABULL, 0xCE4206992A2E788AULL,
      0x8F3172C24954A14FULL, 0xF8D43DE0FF9A09ACULL, 0xEDF6D4E357EC9F89ULL,
      0x90DDB2C3FA640217ULL
    };
    if (idx >= 10u) return false;
    uint32_t hi = keeloqEncrypt(0xA5A50000u ^ (idx * 0x01000193u), 0x1B7A4C2E93F5A681ULL);
    uint32_t lo = keeloqEncrypt(0x5A5A5A5Au ^ (idx * 0x01000193u), 0xC4E9D30F2A75B18CULL);
    outKey = PFX_OBF[idx] ^ (((uint64_t)hi << 32) | lo);
    return true;
  }

  static inline uint8_t rev4(uint8_t b) {
    return (uint8_t)(((b & 1) << 3) | ((b & 2) << 1) | ((b & 4) >> 1) | ((b & 8) >> 3));
  }

  static bool buildProfaluxFrame(uint32_t serial, uint8_t button, uint16_t counter, char out[68]) {
    uint64_t key = 0;
    if (!pfxKeyForSerial(serial, key)) return false;

    uint16_t discrim = (uint16_t)(serial & 0xFFF);
    uint32_t plain = ((uint32_t)(button & 0xF) << 28) | ((uint32_t)(discrim & 0xFFF) << 16) | counter;
    uint32_t enc = keeloqEncrypt(plain, key);

    uint32_t encTx = 0;
    for (int k = 0; k < 32; ++k) encTx |= ((enc >> k) & 1u) << (31 - k);

    uint8_t frame[9];
    memset(frame, 0, sizeof(frame));
    frame[0] = (encTx >> 24) & 0xFF;
    frame[1] = (encTx >> 16) & 0xFF;
    frame[2] = (encTx >>  8) & 0xFF;
    frame[3] =  encTx        & 0xFF;

    uint32_t sr = 0;
    for (int k = 0; k < 28; ++k) sr |= ((serial >> k) & 1u) << (27 - k);
    frame[4] = (sr >> 20) & 0xFF;
    frame[5] = (sr >> 12) & 0xFF;
    frame[6] = (sr >>  4) & 0xFF;
    frame[7] = ((sr & 0xF) << 4) | rev4(button);
    frame[8] = 0x40; // statut '01' = RPT=1

    for (int i = 0; i < 66; ++i) {
      out[i] = ((frame[i / 8] >> (7 - (i % 8))) & 1) ? '1' : '0';
    }
    out[66] = '\0';
    return true;
  }

  // ---- Émission OOK PWM sur GDO0 via périphérique matériel RMT (1 us exact, immunisé Wi-Fi/Zigbee) ----
  void txBurst(const char* bits, int repeats, bool firstIsNewPress = true) {
    stopRxListener();
    const uint16_t te  = (uint16_t)_txTeUs;
    const uint16_t te2 = (uint16_t)(te * 2);
    const uint16_t hdr = (uint16_t)(te * 10);
    const uint16_t gap = 18000; // 18 ms entre trames

    // Prépare 2 trames RMT : [0] RPT=0 (1re trame), [1] RPT=1 (répétitions)
    static rmt_symbol_word_t syms[2][80];
    size_t nSyms = 0;
    for (int f = 0; f < 2; ++f) {
      size_t k = 0;
      for (int i = 0; i < 22; i += 2) {
        syms[f][k++] = { .duration0 = te, .level0 = 1, .duration1 = te, .level1 = 0 };
      }
      syms[f][k++] = { .duration0 = te, .level0 = 1, .duration1 = hdr, .level1 = 0 };
      for (int i = 0; i < 66; ++i) {
        char b = (i == 65) ? ((f == 0) ? '0' : '1') : bits[i];
        if (b == '1') {
          syms[f][k++] = { .duration0 = te,  .level0 = 1, .duration1 = te2, .level1 = 0 };
        } else {
          syms[f][k++] = { .duration0 = te2, .level0 = 1, .duration1 = te,  .level1 = 0 };
        }
      }
      syms[f][k - 1].duration1 = (uint16_t)(syms[f][k - 1].duration1 + gap);
      nSyms = k;
    }

    rmt_channel_handle_t txChan = nullptr;
    rmt_encoder_handle_t copyEnc = nullptr;
    rmt_tx_channel_config_t cfg = {};
    cfg.gpio_num = (gpio_num_t)CC1101_PIN_GDO0;
    cfg.clk_src = RMT_CLK_SRC_DEFAULT;
    cfg.resolution_hz = 1000000; // 1 tick = 1 us exact
    cfg.mem_block_symbols = 48;  // Bloc matériel ESP32-C6
    cfg.trans_queue_depth = 4;

    if (rmt_new_tx_channel(&cfg, &txChan) != ESP_OK) {
      voletLog("error", "CC1101 RMT TX : échec création canal");
      return;
    }
    rmt_copy_encoder_config_t encCfg = {};
    if (rmt_new_copy_encoder(&encCfg, &copyEnc) != ESP_OK) {
      rmt_del_channel(txChan);
      voletLog("error", "CC1101 RMT TX : échec encodeur");
      return;
    }
    rmt_enable(txChan);

    strobe(0x35); // STX
    delayMicroseconds(800); // Calage PLL (FS_AUTOCAL)

    rmt_transmit_config_t txCfg = {};
    txCfg.loop_count = 0;
    for (int r = 0; r < repeats; ++r) {
      int idx = (firstIsNewPress && r == 0) ? 0 : 1;
      rmt_transmit(txChan, copyEnc, syms[idx], nSyms * sizeof(rmt_symbol_word_t), &txCfg);
      rmt_tx_wait_all_done(txChan, 500);
    }

    strobe(0x36); // SIDLE
    rmt_disable(txChan);
    rmt_del_encoder(copyEnc);
    rmt_del_channel(txChan);
    pinMode(CC1101_PIN_GDO0, OUTPUT);
    digitalWrite(CC1101_PIN_GDO0, LOW);
    startRxListener();
  }
};
