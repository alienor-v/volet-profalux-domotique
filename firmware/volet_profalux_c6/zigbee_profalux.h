#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include "config.h"

// ============================================================================
// VÉRIFICATION DU MODE ZIGBEE COORDINATEUR (ARDUINO-ESP32 CORE 3.x)
// ============================================================================
#ifndef ZIGBEE_MODE_ZCZR
#error "Mode Zigbee Coordinateur requis ! Dans Arduino IDE, sélectionnez : Tools -> Zigbee mode -> Zigbee ZCZR (coordinator/router) ainsi que Tools -> Partition Scheme -> Zigbee ZCZR 4MB with spiffs."
#endif

#if __has_include("esp_zigbee_core.h")
  #ifndef CONFIG_ZB_SDK_1xx
    #define CONFIG_ZB_SDK_1xx 1
  #endif
  #include "esp_zigbee_core.h"
  #include "esp_zigbee_cluster.h"
  #include "ha/esp_zigbee_ha_standard.h"
#elif __has_include("compat/esp_zigbee_core.h")
  #ifndef CONFIG_ZB_SDK_1xx
    #define CONFIG_ZB_SDK_1xx 1
  #endif
  #include "compat/esp_zigbee_core.h"
  #include "compat/esp_zigbee_cluster.h"
  #include "compat/ha/esp_zigbee_ha_standard.h"
#else
  #error "Headers esp_zigbee introuvables."
#endif

// ============================================================================
// CONSTANTES ZIGBEE 3.0 & PROFALUX CALYPSHOME Z300 / ZBL300
// ============================================================================
static constexpr uint8_t  ZB_COORD_ENDPOINT        = 1;
static constexpr uint8_t  ZB_DEFAULT_SHUTTER_EP    = 1;
static constexpr uint16_t ZB_INVALID_SHORT_ADDR    = 0xFFFF;
static constexpr uint8_t  ZB_MAX_SHUTTERS          = 8;
static constexpr uint32_t ZB_TASK_STACK_SIZE       = 6144;
static constexpr UBaseType_t ZB_TASK_PRIORITY      = 5;

struct PairedShutter {
  bool     active    = false;
  uint16_t shortAddr = ZB_INVALID_SHORT_ADDR;
  uint8_t  endpoint  = ZB_DEFAULT_SHUTTER_EP;
  uint64_t ieee      = 0;
  int      position  = 100;
  bool     isHeater  = false;
};

// Constantes Zigbee NodOn SIN-4-FP-21 (Fil Pilote 6 ordres)
static constexpr uint16_t ZCL_CLUSTER_NODON_PILOT_WIRE = 0xFC00;
static constexpr uint16_t ZCL_MANUF_CODE_NODON         = 0x128B;
static constexpr uint16_t ZCL_ATTR_NODON_PILOT_MODE    = 0x0000;

// Commandes ZCL standard du cluster Window Covering (0x0102)
static constexpr uint8_t ZCL_WC_CMD_UP_OPEN               = 0x00;
static constexpr uint8_t ZCL_WC_CMD_DOWN_CLOSE            = 0x01;
static constexpr uint8_t ZCL_WC_CMD_STOP                  = 0x02;
static constexpr uint8_t ZCL_WC_CMD_GO_TO_LIFT_PERCENTAGE = 0x05;

// Commande ZCL Stop du cluster Level Control (0x0008)
static constexpr uint8_t ZCL_LEVEL_CMD_STOP               = 0x03;

// ============================================================================
// CLASSE PONT ZIGBEE 3.0 POUR VOLET PROFALUX
// ============================================================================
class ZigbeeProfaluxBridge {
public:
  ZigbeeProfaluxBridge() = default;

  // Démarre la pile Zigbee en coordinateur dans une tâche FreeRTOS dédiée
  void begin(VoletConfig* cfg) {
    _cfg = cfg;
    s_instance = this;

    loadPairingFromNvs();

    if (!_taskStarted) {
      _taskStarted = true;
      BaseType_t ok = xTaskCreate(
        zigbeeTaskEntry,
        "zigbee_coord",
        ZB_TASK_STACK_SIZE,
        this,
        ZB_TASK_PRIORITY,
        &_zbTaskHandle
      );
      if (ok != pdPASS) {
        _taskStarted = false;
        voletLog("error", "Échec de création de la tâche FreeRTOS Zigbee.");
      } else {
        voletLog("info", "Tâche Zigbee 3.0 Coordinateur lancée.");
      }
    }
  }

  // À appeler régulièrement depuis Arduino loop()
  void loop() {
    unsigned long now = millis();

    // 1. Exécution différée d'un reset Zigbee (laisse le temps à l'API HTTP de répondre)
    if (_pendingFactoryReset && (long)(now - _factoryResetAtMs) >= 0) {
      _pendingFactoryReset = false;
      executeFactoryResetNow();
      return;
    }

    // 2. Suivi du compte à rebours Permit Join
    if (_permitJoinActive) {
      if ((long)(now - _permitJoinEndMs) >= 0) {
        _permitJoinActive = false;
        _permitJoinEndMs = 0;
        voletLog("info", "Fenêtre d'appairage Zigbee (Permit Join) expirée.");
      }
    }

    // 3. Interpolation fluide de la position estimée pendant un mouvement
    if (_moving) {
      updateEstimatedPosition(now);
    } else if (_stackReady && _paired && (now - _lastPosPollMs) >= 12000UL) {
      _lastPosPollMs = now;
      pollMotorPosition();
    }

    // 4. Relance automatique de la formation réseau si le démarrage a échoué
    if (_retryFormation && (long)(now - _retryFormationAtMs) >= 0) {
      _retryFormation = false;
      if (_stackInitialized && !_stackReady) {
        voletLog("warn", "Nouvelle tentative de formation du réseau Zigbee...");
        esp_zb_lock_acquire(portMAX_DELAY);
        esp_zb_bdb_start_top_level_commissioning(ESP_ZB_BDB_MODE_NETWORK_FORMATION);
        esp_zb_lock_release();
      }
    }
  }

  // Ouvre le réseau Zigbee pour appairer un volet Profalux (défaut 120s)
  bool openPermitJoin(uint16_t durationSec = 120) {
    if (!_stackReady) {
      voletLog("warn", "Pile Zigbee non prête : impossible d'ouvrir Permit Join.");
      return false;
    }
    if (durationSec < 10) durationSec = 10;
    if (durationSec > 254) durationSec = 254;

    uint8_t dur = static_cast<uint8_t>(durationSec);
    esp_zb_lock_acquire(portMAX_DELAY);
    esp_err_t err = esp_zb_bdb_open_network(dur);
    esp_zb_lock_release();

    if (err != ESP_OK) {
      voletLogf("error", "Échec ouverture réseau Zigbee (err=0x%x).", (int)err);
      return false;
    }

    _permitJoinActive = true;
    _permitJoinEndMs = millis() + (static_cast<unsigned long>(dur) * 1000UL);
    voletLogf("info", "Réseau Zigbee OUVERT (%us). CalypsOne : 4 appuis courts + 1 appui long 15s sur R.", dur);
    return true;
  }

  // Efface tous les appairages enregistrés en NVS et réinitialise le réseau Zigbee
  void resetZigbee() {
    clearPairingFromNvs();
    _paired = false;
    _shortAddr = ZB_INVALID_SHORT_ADDR;
    _endpoint = ZB_DEFAULT_SHUTTER_EP;
    _shutterCount = 0;
    for (uint8_t i = 0; i < ZB_MAX_SHUTTERS; ++i) {
      _shutters[i] = PairedShutter{};
    }
    _permitJoinActive = false;
    _permitJoinEndMs = 0;
    _moving = false;
    _explicitStopped = false;

    voletLog("warn", "Réinitialisation Zigbee demandée : effacement NVS et relance du réseau...");
    if (_stackInitialized) {
      _pendingFactoryReset = true;
      _factoryResetAtMs = millis() + 600;
    }
  }

  // Met le moteur Profalux en mode Identify (Finding & Binding Zigbee 3.0) pendant N secondes
  // pour que la télécommande CalypsOne le retrouve et se lie directement à lui via 1x R + Stop
  bool identifyShutters(uint16_t seconds = 60) {
    if (!_stackInitialized || _shutterCount == 0) return false;
    if (!esp_zb_lock_acquire(pdMS_TO_TICKS(1000))) return false;
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (!_shutters[i].active) continue;
      esp_zb_zcl_identify_cmd_t cmd;
      memset(&cmd, 0, sizeof(cmd));
      cmd.zcl_basic_cmd.dst_addr_u.addr_short = _shutters[i].shortAddr;
      cmd.zcl_basic_cmd.dst_endpoint = _shutters[i].endpoint;
      cmd.zcl_basic_cmd.src_endpoint = ZB_COORD_ENDPOINT;
      cmd.address_mode = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
      cmd.identify_time = seconds;
      esp_zb_zcl_identify_cmd_req(&cmd);
    }
    esp_zb_lock_release();
    voletLogf("info", "Mode Identify Zigbee envoyé aux %u appareil(s) pendant %u s.", _shutterCount, seconds);
    return true;
  }

  // Libère proprement le(s) moteur(s) Profalux du réseau Zigbee de l'ESP32 (sans toucher aux fins de course)
  bool leaveAllDevices() {
    if (!_stackInitialized || _shutterCount == 0) return false;
    if (!esp_zb_lock_acquire(pdMS_TO_TICKS(1000))) return false;
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (!_shutters[i].active) continue;
      esp_zb_zdo_mgmt_leave_req_param_t req;
      memset(&req, 0, sizeof(req));
      req.dst_nwk_addr = _shutters[i].shortAddr;
      req.rejoin = 0;
      req.remove_children = 0;
      esp_zb_zdo_device_leave_req(&req, nullptr, nullptr);
    }
    esp_zb_lock_release();
    voletLogf("info", "Commande Zigbee Leave envoyée aux %u appareil(s).", _shutterCount);
    return true;
  }

  // --------------------------------------------------------------------------
  // COMMANDES MULTI-VOLETS PROFALUX (shutterIndex = -1 pour tous, 0..7 pour 1)
  // --------------------------------------------------------------------------
  bool open(int shutterIndex = -1) {
    if (!ensureCanSend("open")) return false;
    bool inverted = (_cfg != nullptr && _cfg->invertDirection);
    bool anySent = false;

    forEachTarget(shutterIndex, [&](uint8_t idx, PairedShutter& s) {
      bool sent = isDimmerMode()
        ? (sendDimmerOnOffTo(s.shortAddr, s.endpoint, !inverted) && sendDimmerLevelTo(s.shortAddr, s.endpoint, inverted ? 0 : 254))
        : sendWindowCoveringSimpleCmdTo(s.shortAddr, s.endpoint, inverted ? ZCL_WC_CMD_DOWN_CLOSE : ZCL_WC_CMD_UP_OPEN);
      if (sent) {
        s.position = 100;
        anySent = true;
        voletLogf("info", "Volet #%u OUVRIR (mode=%s, addr=0x%04X, ep=%u).", idx + 1, getModeName(), s.shortAddr, s.endpoint);
      }
    });

    if (anySent) {
      startMovementTowards(100);
      savePairingToNvs();
    }
    return anySent;
  }

  bool close(int shutterIndex = -1) {
    if (!ensureCanSend("close")) return false;
    bool inverted = (_cfg != nullptr && _cfg->invertDirection);
    bool anySent = false;

    forEachTarget(shutterIndex, [&](uint8_t idx, PairedShutter& s) {
      bool sent = isDimmerMode()
        ? (sendDimmerLevelTo(s.shortAddr, s.endpoint, inverted ? 254 : 0) && sendDimmerOnOffTo(s.shortAddr, s.endpoint, inverted))
        : sendWindowCoveringSimpleCmdTo(s.shortAddr, s.endpoint, inverted ? ZCL_WC_CMD_UP_OPEN : ZCL_WC_CMD_DOWN_CLOSE);
      if (sent) {
        s.position = 0;
        anySent = true;
        voletLogf("info", "Volet #%u FERMER (mode=%s, addr=0x%04X, ep=%u).", idx + 1, getModeName(), s.shortAddr, s.endpoint);
      }
    });

    if (anySent) {
      startMovementTowards(0);
      savePairingToNvs();
    }
    return anySent;
  }

  bool stop(int shutterIndex = -1) {
    if (!ensureCanSend("stop")) return false;
    bool anySent = false;

    forEachTarget(shutterIndex, [&](uint8_t idx, PairedShutter& s) {
      bool sent = isDimmerMode()
        ? sendDimmerStopTo(s.shortAddr, s.endpoint)
        : sendWindowCoveringSimpleCmdTo(s.shortAddr, s.endpoint, ZCL_WC_CMD_STOP);
      if (sent) {
        anySent = true;
        voletLogf("info", "Volet #%u STOP envoyé (addr=0x%04X).", idx + 1, s.shortAddr);
      }
    });

    if (anySent) {
      if (_moving) updateEstimatedPosition(millis());
      _moving = false;
      _targetPosition = _position;
      _explicitStopped = (_position > 0 && _position < 100);
      _stateVersion++;
      saveLastPositionToNvs(_position);
    }
    return anySent;
  }

  bool setPosition(int pct, int shutterIndex = -1) {
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    if (!ensureCanSend("position")) return false;

    bool inverted = (_cfg != nullptr && _cfg->invertDirection);
    int effectiveOpenPct = inverted ? (100 - pct) : pct;
    bool anySent = false;

    forEachTarget(shutterIndex, [&](uint8_t idx, PairedShutter& s) {
      bool sent = false;
      if (isDimmerMode()) {
        uint8_t level = static_cast<uint8_t>((effectiveOpenPct * 254 + 50) / 100);
        sent = (effectiveOpenPct == 0)
          ? (sendDimmerLevelTo(s.shortAddr, s.endpoint, 0) && sendDimmerOnOffTo(s.shortAddr, s.endpoint, false))
          : (sendDimmerOnOffTo(s.shortAddr, s.endpoint, true) && sendDimmerLevelTo(s.shortAddr, s.endpoint, level));
      } else {
        uint8_t zclLiftClosedPct = static_cast<uint8_t>(100 - effectiveOpenPct);
        sent = sendWindowCoveringLiftPctTo(s.shortAddr, s.endpoint, zclLiftClosedPct);
      }
      if (sent) {
        s.position = pct;
        anySent = true;
        voletLogf("info", "Volet #%u POSITION %d%% (addr=0x%04X).", idx + 1, pct, s.shortAddr);
      }
    });

    if (anySent) {
      startMovementTowards(pct);
      savePairingToNvs();
    }
    return anySent;
  }

  // --------------------------------------------------------------------------
  // COMMANDE CHAUFFAGE FIL PILOTE ZIGBEE (NodOn SIN-4-FP-21)
  // mode: 0=off, 1=comfort, 2=eco, 3=frost, 4=comfort_-1, 5=comfort_-2
  // --------------------------------------------------------------------------
  bool setPilotWireMode(uint16_t addr, uint8_t ep, uint8_t mode) {
    if (!_stackReady || addr == ZB_INVALID_SHORT_ADDR || mode > 5) return false;
    if (ep == 0) ep = 1;

    uint8_t modeVal = mode;
    esp_zb_zcl_attribute_t attr = {};
    attr.id = ZCL_ATTR_NODON_PILOT_MODE;
    attr.data.type = ESP_ZB_ZCL_ATTR_TYPE_8BIT_ENUM;
    attr.data.size = sizeof(uint8_t);
    attr.data.value = &modeVal;

    esp_zb_zcl_write_attr_cmd_t req = {};
    req.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    req.zcl_basic_cmd.dst_endpoint          = ep;
    req.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    req.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    req.clusterID                           = ZCL_CLUSTER_NODON_PILOT_WIRE;
    req.direction                           = ESP_ZB_ZCL_CMD_DIRECTION_TO_SRV;
    req.manuf_specific                      = 1;
    req.manuf_code                          = ZCL_MANUF_CODE_NODON;
    req.attr_number                         = 1;
    req.attr_field                          = &attr;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_write_attr_cmd_req(&req);
    esp_zb_lock_release();

    // Synchronise aussi le cluster On/Off standard (0x0006)
    sendDimmerOnOffTo(addr, ep, mode != 0);

    voletLogf("info", "NodOn Fil Pilote addr=0x%04X ep=%u -> mode=%u", addr, ep, mode);
    return true;
  }

  // Applique un mode Fil Pilote à tous les radiateurs NodOn appairés (isHeater == true)
  int setAllHeatersPilotWireMode(uint8_t mode) {
    if (!_stackReady || mode > 5) return 0;
    int count = 0;
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (_shutters[i].active && _shutters[i].isHeater && _shutters[i].shortAddr != ZB_INVALID_SHORT_ADDR) {
        if (setPilotWireMode(_shutters[i].shortAddr, _shutters[i].endpoint, mode)) {
          count++;
        }
      }
    }
    return count;
  }

  uint8_t getEndpointForAddr(uint16_t addr) const {
    int slot = findShutterByShortAddr(addr);
    if (slot >= 0 && _shutters[slot].endpoint > 0) {
      return _shutters[slot].endpoint;
    }
    return ZB_DEFAULT_SHUTTER_EP;
  }

  // --------------------------------------------------------------------------
  // GETTERS D'ÉTAT (CONFORMES À API_SPEC.md)
  // --------------------------------------------------------------------------
  bool isPaired() const { return _paired; }

  bool isPermitJoinActive() const {
    if (!_permitJoinActive) return false;
    return (long)(_permitJoinEndMs - millis()) > 0;
  }

  int getPermitJoinRemainingSec() const {
    if (!_permitJoinActive) return 0;
    long remMs = (long)(_permitJoinEndMs - millis());
    if (remMs <= 0) return 0;
    return static_cast<int>((remMs + 999L) / 1000L);
  }

  int getPosition() const { return _position; }
  int getTargetPosition() const { return _targetPosition; }
  bool isMoving() const { return _moving; }
  uint32_t getStateVersion() const { return _stateVersion; }

  String getStateString() const {
    if (_moving) {
      if (_targetPosition > _position) return "opening";
      if (_targetPosition < _position) return "closing";
    }
    if (_explicitStopped && _position > 0 && _position < 100) {
      return "stopped";
    }
    if (_position >= 100) return "open";
    if (_position <= 0)   return "closed";
    return "partial";
  }

  uint16_t getShortAddr() const { return _shortAddr; }
  uint8_t  getEndpoint() const  { return _endpoint; }
  bool     isStackReady() const { return _stackReady; }
  uint8_t  getPairedCount() const { return _shutterCount; }

  String getShuttersJson() const {
    String json = "[";
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (i > 0) json += ",";
      char addrBuf[10];
      snprintf(addrBuf, sizeof(addrBuf), "0x%04X", _shutters[i].shortAddr);
      json += "{\"index\":";
      json += String(i);
      json += ",\"shortAddr\":\"";
      json += addrBuf;
      json += "\",\"endpoint\":";
      json += String(_shutters[i].endpoint);
      json += ",\"position\":";
      json += String(_shutters[i].position);
      json += ",\"kind\":\"";
      json += _shutters[i].isHeater ? "heater" : "shutter";
      json += "\"}";
    }
    json += "]";
    return json;
  }

  // --------------------------------------------------------------------------
  // CALLBACKS INTERNES ESP-ZIGBEE (NE PAS APPELER DIRECTEMENT)
  // --------------------------------------------------------------------------
  static ZigbeeProfaluxBridge* instance() { return s_instance; }

  void handleZigbeeSignal(esp_zb_app_signal_t* signalStruct) {
    if (!signalStruct || !signalStruct->p_app_signal) return;

    uint32_t* pSg = signalStruct->p_app_signal;
    esp_err_t errStatus = signalStruct->esp_err_status;
    esp_zb_app_signal_type_t sigType = static_cast<esp_zb_app_signal_type_t>(*pSg);

    switch (sigType) {
      case ESP_ZB_ZDO_SIGNAL_SKIP_STARTUP:
        voletLog("info", "Pile Zigbee initialisée, démarrage du commissionnement...");
        esp_zb_bdb_start_top_level_commissioning(ESP_ZB_BDB_MODE_INITIALIZATION);
        break;

      case ESP_ZB_BDB_SIGNAL_DEVICE_FIRST_START:
      case ESP_ZB_BDB_SIGNAL_DEVICE_REBOOT:
        if (errStatus == ESP_OK) {
          if (esp_zb_bdb_is_factory_new()) {
            voletLog("info", "Création d'un nouveau réseau Zigbee 3.0 Coordinateur...");
            esp_zb_bdb_start_top_level_commissioning(ESP_ZB_BDB_MODE_NETWORK_FORMATION);
          } else {
            _stackReady = true;
            voletLogf("info", "Zigbee Coordinator prêt (PAN=0x%04X, canal=%u, appairé=%s).",
                      esp_zb_get_pan_id(), esp_zb_get_current_channel(),
                      _paired ? "oui" : "non");
          }
        } else {
          voletLogf("error", "Erreur démarrage Zigbee BDB (status=0x%x).", (int)errStatus);
          scheduleFormationRetry();
        }
        break;

      case ESP_ZB_BDB_SIGNAL_FORMATION:
        if (errStatus == ESP_OK) {
          _stackReady = true;
          voletLogf("info", "Réseau Zigbee 3.0 formé (PAN=0x%04X, canal=%u, addr=0x%04X).",
                    esp_zb_get_pan_id(), esp_zb_get_current_channel(),
                    esp_zb_get_short_address());
        } else {
          voletLogf("warn", "Échec formation réseau Zigbee (status=0x%x), nouvelle tentative...",
                    (int)errStatus);
          scheduleFormationRetry();
        }
        break;

      case ESP_ZB_BDB_SIGNAL_STEERING:
        if (errStatus == ESP_OK) {
          voletLog("info", "Steering Zigbee terminé.");
        }
        break;

      case ESP_ZB_ZDO_SIGNAL_DEVICE_ANNCE: {
        auto* devAnnce = reinterpret_cast<esp_zb_zdo_signal_device_annce_params_t*>(
          esp_zb_app_signal_get_params(pSg)
        );
        if (devAnnce != nullptr) {
          onDeviceAnnounced(devAnnce->device_short_addr, devAnnce->ieee_addr);
        }
        break;
      }

      case ESP_ZB_NWK_SIGNAL_PERMIT_JOIN_STATUS: {
        uint8_t* durPtr = reinterpret_cast<uint8_t*>(esp_zb_app_signal_get_params(pSg));
        if (durPtr != nullptr) {
          if (*durPtr > 0) {
            _permitJoinActive = true;
            _permitJoinEndMs = millis() + (static_cast<unsigned long>(*durPtr) * 1000UL);
          } else {
            _permitJoinActive = false;
            _permitJoinEndMs = 0;
          }
        }
        break;
      }

      case ESP_ZB_ZDO_SIGNAL_LEAVE_INDICATION:
        voletLog("warn", "Un périphérique Zigbee a quitté le réseau.");
        break;

      default:
        break;
    }
  }

  esp_err_t handleCoreAction(esp_zb_core_action_callback_id_t callbackId, const void* message) {
    if (callbackId == ESP_ZB_CORE_REPORT_ATTR_CB_ID && message != nullptr) {
      const auto* report = reinterpret_cast<const esp_zb_zcl_report_attr_message_t*>(message);
      if (report->status == ESP_ZB_ZCL_STATUS_SUCCESS &&
          findShutterByShortAddr(report->src_address.u.short_addr) >= 0) {
        onAttributeReport(report);
      }
    } else if (callbackId == ESP_ZB_CORE_CMD_READ_ATTR_RESP_CB_ID && message != nullptr) {
      const auto* resp = reinterpret_cast<const esp_zb_zcl_cmd_read_attr_resp_message_t*>(message);
      if (resp->info.status == ESP_ZB_ZCL_STATUS_SUCCESS &&
          findShutterByShortAddr(resp->info.src_address.u.short_addr) >= 0) {
        onReadAttrResponse(resp);
      }
    }
    return ESP_OK;
  }

private:
  VoletConfig* _cfg = nullptr;
  TaskHandle_t _zbTaskHandle = nullptr;
  bool _taskStarted = false;
  volatile bool _stackInitialized = false;
  volatile bool _stackReady = false;

  // Multi-volets Profalux (jusqu'à 8 moteurs sur le même ESP32-C6)
  bool _paired = false;
  uint16_t _shortAddr = ZB_INVALID_SHORT_ADDR;
  uint8_t _endpoint = ZB_DEFAULT_SHUTTER_EP;
  PairedShutter _shutters[ZB_MAX_SHUTTERS];
  uint8_t _shutterCount = 0;
  uint16_t _lastAnnouncedAddr = ZB_INVALID_SHORT_ADDR;

  // État Permit Join
  volatile bool _permitJoinActive = false;
  volatile unsigned long _permitJoinEndMs = 0;

  // État et position du volet (0 = fermé, 100 = ouvert)
  int _position = 100;
  volatile uint32_t _stateVersion = 0;
  unsigned long _lastPosPollMs = 0;
  float _currentPosFloat = 100.0f;
  int _targetPosition = 100;
  bool _moving = false;
  bool _explicitStopped = false;
  unsigned long _lastMoveUpdateMs = 0;

  // Timers internes non-bloquants
  bool _pendingFactoryReset = false;
  unsigned long _factoryResetAtMs = 0;
  bool _retryFormation = false;
  unsigned long _retryFormationAtMs = 0;

  static inline ZigbeeProfaluxBridge* s_instance = nullptr;

  bool isDimmerMode() const {
    return (_cfg != nullptr && _cfg->zigbeeMode == "dimmer");
  }

  const char* getModeName() const {
    return isDimmerMode() ? "dimmer" : "window_covering";
  }

  bool ensureCanSend(const char* actionName) const {
    if (!_stackReady) {
      voletLogf("warn", "Action '%s' ignorée : coordinateur Zigbee non prêt.", actionName);
      return false;
    }
    if (!_paired || _shortAddr == ZB_INVALID_SHORT_ADDR) {
      voletLogf("warn", "Action '%s' impossible : aucun volet Profalux appairé.", actionName);
      return false;
    }
    return true;
  }

  void scheduleFormationRetry() {
    _retryFormation = true;
    _retryFormationAtMs = millis() + 2000UL;
  }

  void executeFactoryResetNow() {
    voletLog("warn", "Exécution esp_zb_factory_reset() (redémarrage automatique)...");
    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_factory_reset();
    esp_zb_lock_release();
  }

  int findShutterByShortAddr(uint16_t addr) const {
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (_shutters[i].active && _shutters[i].shortAddr == addr) return i;
    }
    return -1;
  }

  int findShutterByIeee(uint64_t ieee) const {
    if (ieee == 0) return -1;
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (_shutters[i].active && _shutters[i].ieee == ieee) return i;
    }
    return -1;
  }

  template <typename Fn>
  void forEachTarget(int shutterIndex, Fn fn) {
    if (shutterIndex >= 0 && shutterIndex < static_cast<int>(_shutterCount)) {
      if (_shutters[shutterIndex].active) {
        fn(static_cast<uint8_t>(shutterIndex), _shutters[shutterIndex]);
      }
      return;
    }
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (_shutters[i].active && !_shutters[i].isHeater && _shutters[i].shortAddr != ZB_INVALID_SHORT_ADDR) {
        fn(i, _shutters[i]);
      }
    }
  }

  // --------------------------------------------------------------------------
  // PERSISTANCE NVS DES VOLETS ZIGBEE (MULTI-VOLETS)
  // --------------------------------------------------------------------------
  void loadPairingFromNvs() {
    Preferences prefs;
    _shutterCount = 0;
    for (uint8_t i = 0; i < ZB_MAX_SHUTTERS; ++i) _shutters[i] = PairedShutter{};

    if (!prefs.begin("volet_zb", true)) {
      _paired = false;
      _shortAddr = ZB_INVALID_SHORT_ADDR;
      _endpoint = ZB_DEFAULT_SHUTTER_EP;
      return;
    }

    uint8_t count = prefs.getUChar("count", 0);
    if (count > ZB_MAX_SHUTTERS) count = ZB_MAX_SHUTTERS;

    if (count > 0) {
      for (uint8_t i = 0; i < count; ++i) {
        char kAddr[12], kEp[12], kIeee[12], kPos[12], kHeat[12];
        snprintf(kAddr, sizeof(kAddr), "s%u_a", i);
        snprintf(kEp,   sizeof(kEp),   "s%u_e", i);
        snprintf(kIeee, sizeof(kIeee), "s%u_i", i);
        snprintf(kPos,  sizeof(kPos),  "s%u_p", i);
        snprintf(kHeat, sizeof(kHeat), "s%u_h", i);
        uint16_t a = prefs.getUShort(kAddr, ZB_INVALID_SHORT_ADDR);
        if (a != ZB_INVALID_SHORT_ADDR) {
          PairedShutter& s = _shutters[_shutterCount++];
          s.active    = true;
          s.shortAddr = a;
          s.endpoint  = prefs.getUChar(kEp, ZB_DEFAULT_SHUTTER_EP);
          if (s.endpoint == 0) s.endpoint = ZB_DEFAULT_SHUTTER_EP;
          s.ieee      = prefs.getULong64(kIeee, 0);
          s.position  = constrain(prefs.getInt(kPos, 100), 0, 100);
          s.isHeater  = prefs.getBool(kHeat, false);
        }
      }
    } else {
      // Compatibilité avec ancienne sauvegarde mono-volet
      bool legacyPaired = prefs.getBool("paired", false);
      uint16_t legacyAddr = prefs.getUShort("short_addr", ZB_INVALID_SHORT_ADDR);
      if (legacyPaired && legacyAddr != ZB_INVALID_SHORT_ADDR) {
        PairedShutter& s = _shutters[_shutterCount++];
        s.active    = true;
        s.shortAddr = legacyAddr;
        s.endpoint  = prefs.getUChar("endpoint", ZB_DEFAULT_SHUTTER_EP);
        if (s.endpoint == 0) s.endpoint = ZB_DEFAULT_SHUTTER_EP;
        s.position  = constrain(prefs.getInt("last_pos", 100), 0, 100);
      }
    }

    _position = constrain(prefs.getInt("last_pos", _shutterCount > 0 ? _shutters[0].position : 100), 0, 100);
    prefs.end();

    _paired = (_shutterCount > 0);
    if (_paired) {
      _shortAddr = _shutters[0].shortAddr;
      _endpoint  = _shutters[0].endpoint;
      voletLogf("info", "%u volet(s) Profalux chargé(s) depuis NVS.", _shutterCount);
    } else {
      _shortAddr = ZB_INVALID_SHORT_ADDR;
      _endpoint  = ZB_DEFAULT_SHUTTER_EP;
      voletLog("info", "Aucun volet Profalux appairé en mémoire NVS.");
    }
    _currentPosFloat = static_cast<float>(_position);
    _targetPosition = _position;
  }

  void savePairingToNvs() {
    Preferences prefs;
    if (!prefs.begin("volet_zb", false)) return;
    prefs.putBool("paired", _paired);
    prefs.putUShort("short_addr", _shortAddr);
    prefs.putUChar("endpoint", _endpoint);
    prefs.putInt("last_pos", _position);
    prefs.putUChar("count", _shutterCount);
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      char kAddr[12], kEp[12], kIeee[12], kPos[12], kHeat[12];
      snprintf(kAddr, sizeof(kAddr), "s%u_a", i);
      snprintf(kEp,   sizeof(kEp),   "s%u_e", i);
      snprintf(kIeee, sizeof(kIeee), "s%u_i", i);
      snprintf(kPos,  sizeof(kPos),  "s%u_p", i);
      snprintf(kHeat, sizeof(kHeat), "s%u_h", i);
      prefs.putUShort(kAddr, _shutters[i].shortAddr);
      prefs.putUChar(kEp, _shutters[i].endpoint);
      prefs.putULong64(kIeee, _shutters[i].ieee);
      prefs.putInt(kPos, _shutters[i].position);
      prefs.putBool(kHeat, _shutters[i].isHeater);
    }
    prefs.end();
  }

  void saveLastPositionToNvs(int pos) {
    Preferences prefs;
    if (!prefs.begin("volet_zb", false)) return;
    prefs.putInt("last_pos", pos);
    prefs.end();
  }

  void clearPairingFromNvs() {
    Preferences prefs;
    if (!prefs.begin("volet_zb", false)) return;
    prefs.clear();
    prefs.end();
  }

  // --------------------------------------------------------------------------
  // INTERPOLATION DE POSITION PENDANT LE MOUVEMENT
  // --------------------------------------------------------------------------
  void startMovementTowards(int targetPct) {
    if (_moving) {
      updateEstimatedPosition(millis());
    }
    _targetPosition = targetPct;
    _explicitStopped = false;
    _lastMoveUpdateMs = millis();

    if (_position == _targetPosition) {
      _moving = false;
      saveLastPositionToNvs(_position);
    } else {
      _moving = true;
    }
    _stateVersion++;
  }

  void updateEstimatedPosition(unsigned long nowMs) {
    unsigned long elapsedMs = nowMs - _lastMoveUpdateMs;
    if (elapsedMs < 100) return; // Mise à jour max 10 Hz
    _lastMoveUpdateMs = nowMs;

    int travelSec = (_cfg != nullptr && _cfg->travelTimeSec >= 5) ? _cfg->travelTimeSec : 25;
    float pctPerSec = 100.0f / static_cast<float>(travelSec);
    float delta = pctPerSec * (static_cast<float>(elapsedMs) / 1000.0f);

    if (_targetPosition > _currentPosFloat) {
      _currentPosFloat += delta;
      if (_currentPosFloat >= static_cast<float>(_targetPosition)) {
        _currentPosFloat = static_cast<float>(_targetPosition);
        _moving = false;
      }
    } else if (_targetPosition < _currentPosFloat) {
      _currentPosFloat -= delta;
      if (_currentPosFloat <= static_cast<float>(_targetPosition)) {
        _currentPosFloat = static_cast<float>(_targetPosition);
        _moving = false;
      }
    } else {
      _moving = false;
    }

    int rounded = static_cast<int>(_currentPosFloat + 0.5f);
    if (rounded < 0) rounded = 0;
    if (rounded > 100) rounded = 100;
    _position = rounded;

    if (!_moving) {
      saveLastPositionToNvs(_position);
    }
  }

  // --------------------------------------------------------------------------
  // ENVOI DES COMMANDES ZCL (WINDOW COVERING 0x0102 & DIMMER 0x0006/0x0008)
  // --------------------------------------------------------------------------
  bool sendWindowCoveringSimpleCmdTo(uint16_t addr, uint8_t ep, uint8_t cmdId) {
    esp_zb_zcl_custom_cluster_cmd_req_t cmdReq = {};
    cmdReq.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    cmdReq.zcl_basic_cmd.dst_endpoint          = ep;
    cmdReq.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    cmdReq.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    cmdReq.profile_id                          = ESP_ZB_AF_HA_PROFILE_ID;
    cmdReq.cluster_id                          = ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING;
    cmdReq.direction                           = ESP_ZB_ZCL_CMD_DIRECTION_TO_SRV;
    cmdReq.custom_cmd_id                       = cmdId;
    cmdReq.data.type                           = ESP_ZB_ZCL_ATTR_TYPE_NULL;
    cmdReq.data.size                           = 0;
    cmdReq.data.value                          = nullptr;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_custom_cluster_cmd_req(&cmdReq);
    esp_zb_lock_release();
    return true;
  }

  bool sendWindowCoveringLiftPctTo(uint16_t addr, uint8_t ep, uint8_t zclLiftClosedPct) {
    if (zclLiftClosedPct > 100) zclLiftClosedPct = 100;
    uint8_t payload = zclLiftClosedPct;

    esp_zb_zcl_custom_cluster_cmd_req_t cmdReq = {};
    cmdReq.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    cmdReq.zcl_basic_cmd.dst_endpoint          = ep;
    cmdReq.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    cmdReq.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    cmdReq.profile_id                          = ESP_ZB_AF_HA_PROFILE_ID;
    cmdReq.cluster_id                          = ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING;
    cmdReq.direction                           = ESP_ZB_ZCL_CMD_DIRECTION_TO_SRV;
    cmdReq.custom_cmd_id                       = ZCL_WC_CMD_GO_TO_LIFT_PERCENTAGE;
    cmdReq.data.type                           = ESP_ZB_ZCL_ATTR_TYPE_U8;
    cmdReq.data.size                           = sizeof(uint8_t);
    cmdReq.data.value                          = &payload;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_custom_cluster_cmd_req(&cmdReq);
    esp_zb_lock_release();
    return true;
  }

  bool sendDimmerOnOffTo(uint16_t addr, uint8_t ep, bool on) {
    esp_zb_zcl_on_off_cmd_t cmdReq = {};
    cmdReq.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    cmdReq.zcl_basic_cmd.dst_endpoint          = ep;
    cmdReq.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    cmdReq.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    cmdReq.on_off_cmd_id                       = on ? ESP_ZB_ZCL_CMD_ON_OFF_ON_ID : ESP_ZB_ZCL_CMD_ON_OFF_OFF_ID;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_on_off_cmd_req(&cmdReq);
    esp_zb_lock_release();
    return true;
  }

  bool sendDimmerLevelTo(uint16_t addr, uint8_t ep, uint8_t level) {
    if (level > 254) level = 254;

    esp_zb_zcl_move_to_level_cmd_t cmdReq = {};
    cmdReq.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    cmdReq.zcl_basic_cmd.dst_endpoint          = ep;
    cmdReq.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    cmdReq.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    cmdReq.level                               = level;
    cmdReq.transition_time                     = 0x0000;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_level_move_to_level_cmd_req(&cmdReq);
    esp_zb_lock_release();
    return true;
  }

  bool sendDimmerStopTo(uint16_t addr, uint8_t ep) {
    esp_zb_zcl_custom_cluster_cmd_req_t cmdReq = {};
    cmdReq.zcl_basic_cmd.dst_addr_u.addr_short = addr;
    cmdReq.zcl_basic_cmd.dst_endpoint          = ep;
    cmdReq.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
    cmdReq.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
    cmdReq.profile_id                          = ESP_ZB_AF_HA_PROFILE_ID;
    cmdReq.cluster_id                          = ESP_ZB_ZCL_CLUSTER_ID_LEVEL_CONTROL;
    cmdReq.direction                           = ESP_ZB_ZCL_CMD_DIRECTION_TO_SRV;
    cmdReq.custom_cmd_id                       = ZCL_LEVEL_CMD_STOP;
    cmdReq.data.type                           = ESP_ZB_ZCL_ATTR_TYPE_NULL;
    cmdReq.data.size                           = 0;
    cmdReq.data.value                          = nullptr;

    esp_zb_lock_acquire(portMAX_DELAY);
    esp_zb_zcl_custom_cluster_cmd_req(&cmdReq);
    esp_zb_lock_release();
    return true;
  }

  // --------------------------------------------------------------------------
  // DÉCOUVERTE AUTOMATIQUE MULTI-VOLETS PROFALUX (JUSQU'À 8 SUR 1 ESP32-C6)
  // --------------------------------------------------------------------------
  void onDeviceAnnounced(uint16_t shortAddr, const esp_zb_ieee_addr_t ieeeAddr) {
    uint64_t ieee64 = 0;
    for (int i = 7; i >= 0; --i) {
      ieee64 = (ieee64 << 8) | ieeeAddr[i];
    }

    int slot = findShutterByIeee(ieee64);
    if (slot < 0) slot = findShutterByShortAddr(shortAddr);
    if (slot < 0) {
      if (_shutterCount < ZB_MAX_SHUTTERS) {
        slot = _shutterCount++;
      } else {
        voletLog("warn", "Limite de 8 volets Profalux atteinte sur cet ESP32-C6.");
        return;
      }
    }

    PairedShutter& s = _shutters[slot];
    s.active = true;
    s.shortAddr = shortAddr;
    s.ieee = ieee64;
    if (s.endpoint == 0) s.endpoint = ZB_DEFAULT_SHUTTER_EP;

    _lastAnnouncedAddr = shortAddr;
    _shortAddr = _shutters[0].shortAddr;
    _endpoint  = _shutters[0].endpoint;
    _paired = true;
    savePairingToNvs();

    voletLogf("info", "Volet Profalux #%d appairé ! addr=0x%04X (total=%u)", slot + 1, shortAddr, _shutterCount);

    esp_zb_zdo_active_ep_req_param_t activeEpReq = {};
    activeEpReq.addr_of_interest = shortAddr;
    esp_zb_zdo_active_ep_req(&activeEpReq, activeEpCallback, this);
  }

  static void activeEpCallback(esp_zb_zdp_status_t zdoStatus, uint8_t epCount, uint8_t* epList, void* userCtx) {
    auto* self = static_cast<ZigbeeProfaluxBridge*>(userCtx);
    if (!self || zdoStatus != ESP_ZB_ZDP_STATUS_SUCCESS || epCount == 0 || !epList) {
      return;
    }

    uint16_t targetAddr = (self->_lastAnnouncedAddr != ZB_INVALID_SHORT_ADDR) ? self->_lastAnnouncedAddr : self->_shortAddr;
    int slot = self->findShutterByShortAddr(targetAddr);
    if (slot >= 0) {
      self->_shutters[slot].endpoint = epList[0];
      if (slot == 0) self->_endpoint = epList[0];
      self->savePairingToNvs();
      voletLogf("info", "Endpoint actif Profalux #%d détecté : ep=%u.", slot + 1, epList[0]);
    }

    esp_zb_zdo_simple_desc_req_param_t simpleDescReq = {};
    simpleDescReq.addr_of_interest = targetAddr;
    simpleDescReq.endpoint = epList[0];
    esp_zb_zdo_simple_desc_req(&simpleDescReq, simpleDescCallback, self);
  }

  static void simpleDescCallback(esp_zb_zdp_status_t zdoStatus, esp_zb_af_simple_desc_1_1_t* simpleDesc, void* userCtx) {
    auto* self = static_cast<ZigbeeProfaluxBridge*>(userCtx);
    if (!self || zdoStatus != ESP_ZB_ZDP_STATUS_SUCCESS || !simpleDesc) {
      return;
    }

    bool hasWindowCovering = false;
    bool hasLevelControl = false;
    bool hasPilotWire = false;
    uint16_t* clusterList = simpleDesc->app_cluster_list;
    for (uint8_t i = 0; i < simpleDesc->app_input_cluster_count; ++i) {
      uint16_t cid = clusterList[i];
      if (cid == ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING) hasWindowCovering = true;
      if (cid == ESP_ZB_ZCL_CLUSTER_ID_LEVEL_CONTROL)   hasLevelControl = true;
      if (cid == ZCL_CLUSTER_NODON_PILOT_WIRE)          hasPilotWire = true;
    }

    if (hasPilotWire) {
      uint16_t targetAddr = (self->_lastAnnouncedAddr != ZB_INVALID_SHORT_ADDR) ? self->_lastAnnouncedAddr : self->_shortAddr;
      int slot = self->findShutterByShortAddr(targetAddr);
      if (slot >= 0) {
        self->_shutters[slot].isHeater = true;
        self->savePairingToNvs();
      }
      voletLogf("info", "NodOn SIN-4-FP-21 (Fil Pilote 0xFC00) détecté ! addr=0x%04X ep=%u",
                targetAddr, simpleDesc->endpoint);
    } else if (hasWindowCovering) {
      voletLog("info", "Profalux : cluster Window Covering (0x0102) confirmé.");
    } else if (hasLevelControl) {
      voletLog("info", "Profalux : cluster Level Control (0x0008) détecté (mode 'dimmer' recommandé).");
    } else {
      voletLogf("warn", "Profalux : profil détecté devId=0x%04X, %u clusters serveur.",
                simpleDesc->app_device_id, simpleDesc->app_input_cluster_count);
    }
  }

  void onAttributeReport(const esp_zb_zcl_report_attr_message_t* report) {
    if (!report || !report->attribute.data.value) return;
    bool inverted = (_cfg != nullptr && _cfg->invertDirection);
    int slot = findShutterByShortAddr(report->src_address.u.short_addr);

    if (report->cluster == ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING &&
        report->attribute.id == ESP_ZB_ZCL_ATTR_WINDOW_COVERING_CURRENT_POSITION_LIFT_PERCENTAGE_ID) {
      uint8_t zclClosedPct = *reinterpret_cast<const uint8_t*>(report->attribute.data.value);
      if (zclClosedPct <= 100) {
        int openPct = inverted ? static_cast<int>(zclClosedPct) : (100 - static_cast<int>(zclClosedPct));
        if (slot >= 0) _shutters[slot].position = openPct;
        _position = openPct;
        _currentPosFloat = static_cast<float>(openPct);
        _targetPosition = openPct;
        _moving = false;
        _stateVersion++;
        savePairingToNvs();
        voletLogf("info", "Retour moteur Profalux #%d (0x0102) : position=%d%%.", slot + 1, openPct);
      }
    } else if (report->cluster == ESP_ZB_ZCL_CLUSTER_ID_LEVEL_CONTROL &&
               report->attribute.id == ESP_ZB_ZCL_ATTR_LEVEL_CONTROL_CURRENT_LEVEL_ID) {
      uint8_t level = *reinterpret_cast<const uint8_t*>(report->attribute.data.value);
      int openPct = (static_cast<int>(level) * 100 + 127) / 254;
      if (openPct > 100) openPct = 100;
      if (inverted) openPct = 100 - openPct;
      if (slot >= 0) _shutters[slot].position = openPct;
      _position = openPct;
      _currentPosFloat = static_cast<float>(openPct);
      _targetPosition = openPct;
      _moving = false;
      _stateVersion++;
      savePairingToNvs();
      voletLogf("info", "Retour moteur Profalux #%d (0x0008) : position=%d%%.", slot + 1, openPct);
    }
  }

  void pollMotorPosition() {
    if (!_stackReady || _shutterCount == 0) return;
    if (!esp_zb_lock_acquire(pdMS_TO_TICKS(50))) return;
    for (uint8_t i = 0; i < _shutterCount; ++i) {
      if (!_shutters[i].active || _shutters[i].isHeater) continue;
      // Interroge uniquement le vrai moteur (endpoint >= 2 ou premier volet)
      if (_shutterCount > 1 && _shutters[i].endpoint < 2) continue;
      uint16_t attrId = ESP_ZB_ZCL_ATTR_WINDOW_COVERING_CURRENT_POSITION_LIFT_PERCENTAGE_ID;
      esp_zb_zcl_read_attr_cmd_t req = {};
      req.zcl_basic_cmd.dst_addr_u.addr_short = _shutters[i].shortAddr;
      req.zcl_basic_cmd.dst_endpoint          = _shutters[i].endpoint;
      req.zcl_basic_cmd.src_endpoint          = ZB_COORD_ENDPOINT;
      req.address_mode                        = ESP_ZB_APS_ADDR_MODE_16_ENDP_PRESENT;
      req.clusterID                           = ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING;
      req.direction                           = ESP_ZB_ZCL_CMD_DIRECTION_TO_SRV;
      req.attr_number                         = 1;
      req.attr_field                          = &attrId;
      esp_zb_zcl_read_attr_cmd_req(&req);
      break;
    }
    esp_zb_lock_release();
  }

  void onReadAttrResponse(const esp_zb_zcl_cmd_read_attr_resp_message_t* resp) {
    if (!resp) return;
    bool inverted = (_cfg != nullptr && _cfg->invertDirection);
    int slot = findShutterByShortAddr(resp->info.src_address.u.short_addr);
    for (auto* v = resp->variables; v != nullptr; v = v->next) {
      if (v->status != ESP_ZB_ZCL_STATUS_SUCCESS || !v->attribute.data.value) continue;
      if (resp->info.cluster == ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING &&
          v->attribute.id == ESP_ZB_ZCL_ATTR_WINDOW_COVERING_CURRENT_POSITION_LIFT_PERCENTAGE_ID) {
        uint8_t zclClosedPct = *reinterpret_cast<const uint8_t*>(v->attribute.data.value);
        if (zclClosedPct <= 100) {
          int openPct = inverted ? static_cast<int>(zclClosedPct) : (100 - static_cast<int>(zclClosedPct));
          if (abs(openPct - _position) >= 2) {
            if (slot >= 0) _shutters[slot].position = openPct;
            _position = openPct;
            _currentPosFloat = static_cast<float>(openPct);
            _targetPosition = openPct;
            _moving = false;
            _stateVersion++;
            savePairingToNvs();
            voletLogf("info", "Sync moteur Salon (Zigbee) : position réelle=%d%%.", openPct);
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // TÂCHE FREERTOS PRINCIPALE DE LA PILE ZIGBEE 3.0
  // --------------------------------------------------------------------------
  static void zigbeeTaskEntry(void* param) {
    auto* self = static_cast<ZigbeeProfaluxBridge*>(param);
    self->runZigbeeTask();
  }

  static esp_err_t zbCoreActionHandler(esp_zb_core_action_callback_id_t callbackId, const void* message) {
    if (s_instance != nullptr) {
      return s_instance->handleCoreAction(callbackId, message);
    }
    return ESP_OK;
  }

  void runZigbeeTask() {
    esp_zb_platform_config_t platformCfg = {};
    platformCfg.radio_config.radio_mode = ZB_RADIO_MODE_NATIVE;
    platformCfg.host_config.host_connection_mode = ZB_HOST_CONNECTION_MODE_NONE;
    ESP_ERROR_CHECK(esp_zb_platform_config(&platformCfg));

    esp_zb_cfg_t zbNwkCfg = {};
    zbNwkCfg.esp_zb_role = ESP_ZB_DEVICE_TYPE_COORDINATOR;
    zbNwkCfg.install_code_policy = false;
    zbNwkCfg.nwk_cfg.zczr_cfg.max_children = 10;
    esp_zb_init(&zbNwkCfg);

    // Construction de l'endpoint Coordinateur avec clients Window Covering, On/Off et Level Control
    esp_zb_cluster_list_t* clusterList = esp_zb_zcl_cluster_list_create();

    esp_zb_attribute_list_t* basicCluster = esp_zb_basic_cluster_create(nullptr);
    esp_zb_cluster_list_add_basic_cluster(clusterList, basicCluster, ESP_ZB_ZCL_CLUSTER_SERVER_ROLE);

    esp_zb_attribute_list_t* identifyCluster = esp_zb_identify_cluster_create(nullptr);
    esp_zb_cluster_list_add_identify_cluster(clusterList, identifyCluster, ESP_ZB_ZCL_CLUSTER_SERVER_ROLE);

    esp_zb_attribute_list_t* wcClient = esp_zb_zcl_attr_list_create(ESP_ZB_ZCL_CLUSTER_ID_WINDOW_COVERING);
    esp_zb_cluster_list_add_window_covering_cluster(clusterList, wcClient, ESP_ZB_ZCL_CLUSTER_CLIENT_ROLE);

    esp_zb_attribute_list_t* onOffClient = esp_zb_zcl_attr_list_create(ESP_ZB_ZCL_CLUSTER_ID_ON_OFF);
    esp_zb_cluster_list_add_on_off_cluster(clusterList, onOffClient, ESP_ZB_ZCL_CLUSTER_CLIENT_ROLE);

    esp_zb_attribute_list_t* levelClient = esp_zb_zcl_attr_list_create(ESP_ZB_ZCL_CLUSTER_ID_LEVEL_CONTROL);
    esp_zb_cluster_list_add_level_cluster(clusterList, levelClient, ESP_ZB_ZCL_CLUSTER_CLIENT_ROLE);

    esp_zb_ep_list_t* epList = esp_zb_ep_list_create();
    esp_zb_endpoint_config_t epCfg = {};
    epCfg.endpoint = ZB_COORD_ENDPOINT;
    epCfg.app_profile_id = ESP_ZB_AF_HA_PROFILE_ID;
    epCfg.app_device_id = ESP_ZB_HA_WINDOW_COVERING_CONTROLLER_DEVICE_ID;
    epCfg.app_device_version = 0;

    esp_zb_ep_list_add_ep(epList, clusterList, epCfg);
    esp_zb_device_register(epList);

    esp_zb_core_action_handler_register(zbCoreActionHandler);
    esp_zb_set_primary_network_channel_set(ESP_ZB_TRANSCEIVER_ALL_CHANNELS_MASK);

    _stackInitialized = true;
    ESP_ERROR_CHECK(esp_zb_start(false));
    esp_zb_stack_main_loop();
  }
};

// ============================================================================
// HANDLER GLOBAL C REQUIS PAR ESP-ZIGBEE-SDK
// ============================================================================
extern "C" void esp_zb_app_signal_handler(esp_zb_app_signal_t* signal_struct) {
  ZigbeeProfaluxBridge* bridge = ZigbeeProfaluxBridge::instance();
  if (bridge != nullptr) {
    bridge->handleZigbeeSignal(signal_struct);
  }
}
