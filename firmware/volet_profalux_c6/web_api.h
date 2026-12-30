#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>
#include <Update.h>
#include <time.h>
#include <stdlib.h>

#include "config.h"
#include "zigbee_profalux.h"
#include "cc1101_profalux.h"
#include "solar_scheduler.h"
#include "heater_scheduler.h"
#include "cloud_relay.h"

// ============================================================================
// MICRO-INTERFACE WEB EMBARQUÉE EN FLASH (PROGMEM) — FONCTIONNE HORS LIGNE
// ============================================================================
static const char VOLET_EMBEDDED_UI_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Volet Profalux ESP32-C6</title>
<style>
:root{--bg:#0f172a;--card:#1e293b;--border:#334155;--text:#f8fafc;--muted:#94a3b8;--accent:#38bdf8;--ok:#22c55e;--warn:#f59e0b;--err:#ef4444}
*{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
body{background:var(--bg);color:var(--text);min-height:100vh;padding:16px;display:flex;justify-content:center}
.wrap{width:100%;max-width:440px;display:flex;flex-direction:column;gap:14px}
header{display:flex;justify-content:space-between;align-items:center;padding:4px 2px}
h1{font-size:1.15rem;font-weight:700;letter-spacing:-.01em}
.sub{font-size:.78rem;color:var(--muted)}
.pill{font-size:.75rem;padding:4px 10px;border-radius:999px;font-weight:600;border:1px solid var(--border);background:#0b1220}
.pill.ok{color:var(--ok);border-color:rgba(34,197,94,.4)}
.pill.warn{color:var(--warn);border-color:rgba(245,158,11,.4)}
.pill.err{color:var(--err);border-color:rgba(239,68,68,.4)}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:14px}
.visual-row{display:flex;align-items:center;gap:18px}
.window{width:96px;height:112px;border:3px solid #64748b;border-radius:8px;background:linear-gradient(180deg,#38bdf8 0%,#bae6fd 65%,#7dd3fc 100%);position:relative;overflow:hidden;flex-shrink:0}
.shutter{position:absolute;top:0;left:0;right:0;height:0%;background:repeating-linear-gradient(180deg,#cbd5e1 0px,#cbd5e1 9px,#94a3b8 9px,#94a3b8 11px);transition:height .35s ease;border-bottom:3px solid #475569}
.pos-info{flex:1}
.pos-big{font-size:2.4rem;font-weight:800;line-height:1;color:var(--accent)}
.pos-state{font-size:.9rem;color:var(--muted);margin-top:4px}
.btns{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px}
button{border:none;border-radius:12px;padding:14px 10px;font-size:.95rem;font-weight:700;cursor:pointer;color:#fff;transition:transform .08s,opacity .15s}
button:active{transform:scale(.96)}
.b-up{background:#0284c7}
.b-stop{background:#dc2626}
.b-down{background:#334155}
.b-sec{background:#1e293b;border:1px solid var(--border);color:var(--text);padding:10px 12px;font-size:.85rem}
.b-sec.active{border-color:var(--warn);color:var(--warn)}
.slider-wrap{display:flex;flex-direction:column;gap:8px}
.slider-top{display:flex;justify-content:space-between;font-size:.85rem;color:var(--muted)}
input[type=range]{width:100%;accent-color:var(--accent);height:8px;cursor:pointer}
.presets{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
.presets button{padding:7px 4px;font-size:.78rem;background:#0f172a;border:1px solid var(--border);color:var(--muted);border-radius:8px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.stat{background:#0f172a;border:1px solid var(--border);border-radius:10px;padding:10px}
.stat .k{font-size:.72rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.stat .v{font-size:1rem;font-weight:700;margin-top:3px}
.hint{font-size:.76rem;color:var(--muted);line-height:1.4}
.toast{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:#0f172a;border:1px solid var(--accent);color:var(--text);padding:9px 16px;border-radius:999px;font-size:.82rem;opacity:0;pointer-events:none;transition:opacity .25s}
.toast.show{opacity:1}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Volet Profalux</h1>
      <div class="sub" id="hdrMeta">ESP32-C6 • Connexion...</div>
    </div>
    <span class="pill warn" id="zbBadge">Zigbee...</span>
  </header>

  <section class="card">
    <div class="visual-row">
      <div class="window"><div class="shutter" id="shutterEl"></div></div>
      <div class="pos-info">
        <div class="pos-big"><span id="posVal">--</span>%</div>
        <div class="pos-state" id="stateTxt">Lecture de l'état...</div>
        <div class="sub" style="margin-top:6px" id="timeTxt">--:--:--</div>
      </div>
    </div>

    <div class="btns">
      <button class="b-up" onclick="cmd('open')">&#9650; Monter</button>
      <button class="b-stop" onclick="cmd('stop')">&#9632; Stop</button>
      <button class="b-down" onclick="cmd('close')">&#9660; Descendre</button>
    </div>

    <div class="slider-wrap">
      <div class="slider-top">
        <span>Position souhaitée (0% fermé, 100% ouvert)</span>
        <strong id="sliderLbl">--%</strong>
      </div>
      <input type="range" id="posSlider" min="0" max="100" value="100"
             oninput="document.getElementById('sliderLbl').textContent=this.value+'%'"
             onchange="cmdPos(parseInt(this.value,10))">
      <div class="presets">
        <button onclick="cmdPos(0)">0%</button>
        <button onclick="cmdPos(25)">25%</button>
        <button onclick="cmdPos(50)">50%</button>
        <button onclick="cmdPos(75)">75%</button>
        <button onclick="cmdPos(100)">100%</button>
      </div>
    </div>
  </section>

  <section class="card">
    <div class="grid2">
      <div class="stat"><div class="k">Lever du soleil</div><div class="v" id="sunriseVal">--:--</div></div>
      <div class="stat"><div class="k">Coucher du soleil</div><div class="v" id="sunsetVal">--:--</div></div>
    </div>
    <div class="stat">
      <div class="k">Prochain horaire automatique</div>
      <div class="v" id="nextSchVal">Aucun</div>
    </div>
    <div class="grid2">
      <button class="b-sec" id="vacBtn" onclick="toggleVac()">Mode vacances : NON</button>
      <button class="b-sec" id="pairBtn" onclick="startPair()">Appairer Zigbee</button>
    </div>
    <p class="hint" id="pairHint">Appairage CalypsOne : cliquez sur « Appairer Zigbee », puis avec un trombone dans le trou R au dos de la télécommande : 4 appuis courts + 1 appui long de 15 s.</p>
  </section>
</div>
<div class="toast" id="toast"></div>
<script>
const STATES={open:'Ouvert',closed:'Fermé',partial:'Ouverture partielle',opening:'Ouverture en cours...',closing:'Fermeture en cours...',stopped:'Arrêté'};
let isDragging=false, vacState=false;
const slider=document.getElementById('posSlider');
slider.addEventListener('pointerdown',()=>isDragging=true);
window.addEventListener('pointerup',()=>isDragging=false);

function showToast(m){
  const t=document.getElementById('toast');
  t.textContent=m;t.classList.add('show');
  setTimeout(()=>t.classList.remove('show'),2400);
}

async function api(path,body){
  const opt=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  const r=await fetch(path,opt);
  return r.json();
}

async function cmd(action){
  try{
    await api('/api/control',{action});
    showToast(action==='open'?'Montée lancée':action==='close'?'Descente lancée':'Volet arrêté');
    setTimeout(refresh,350);
  }catch(e){showToast('Erreur de communication');}
}

async function cmdPos(value){
  try{
    await api('/api/control',{action:'position',value});
    showToast('Position cible : '+value+'%');
    setTimeout(refresh,350);
  }catch(e){showToast('Erreur de communication');}
}

async function startPair(){
  try{
    await api('/api/zigbee/pair',{durationSec:120});
    showToast('Appairage Zigbee ouvert 120s');
    refresh();
  }catch(e){showToast('Erreur appairage');}
}

async function toggleVac(){
  try{
    await api('/api/schedules',{vacationMode:!vacState});
    showToast(!vacState?'Mode vacances activé':'Mode vacances désactivé');
    refresh();
  }catch(e){showToast('Erreur mode vacances');}
}

async function refresh(){
  try{
    const d=await api('/api/status');
    document.getElementById('hdrMeta').textContent=(d.solar?.city||'Lausanne')+' • '+(d.ip||'--');
    const pos=Math.max(0,Math.min(100,d.position??0));
    document.getElementById('posVal').textContent=pos;
    document.getElementById('shutterEl').style.height=(100-pos)+'%';
    document.getElementById('stateTxt').textContent=STATES[d.state]||d.state||'Inconnu';
    document.getElementById('timeTxt').textContent=(d.date||'')+' '+(d.time||'');
    if(!isDragging){
      slider.value=pos;
      document.getElementById('sliderLbl').textContent=pos+'%';
    }
    document.getElementById('sunriseVal').textContent=d.solar?.sunrise||'--:--';
    document.getElementById('sunsetVal').textContent=d.solar?.sunset||'--:--';

    const zb=document.getElementById('zbBadge');
    if(d.zigbeePermitJoin){
      zb.className='pill warn';
      zb.textContent='Appairage '+d.zigbeePermitJoinRemainingSec+'s';
    }else if(d.zigbeePaired){
      zb.className='pill ok';
      zb.textContent='Zigbee connecté';
    }else{
      zb.className='pill err';
      zb.textContent='Non appairé';
    }

    vacState=!!d.vacationMode;
    const vb=document.getElementById('vacBtn');
    vb.textContent='Mode vacances : '+(vacState?'OUI':'NON');
    vb.className='b-sec'+(vacState?' active':'');

    const ns=document.getElementById('nextSchVal');
    if(vacState){
      ns.textContent='En pause (mode vacances)';
    }else if(d.nextSchedule){
      const act=d.nextSchedule.action==='open'?'Ouvrir':d.nextSchedule.action==='close'?'Fermer':'Position';
      ns.textContent=d.nextSchedule.time+' — '+d.nextSchedule.name+' ('+act+')';
    }else{
      ns.textContent='Aucun horaire actif';
    }
  }catch(e){
    document.getElementById('hdrMeta').textContent='Hors ligne / reconnexion...';
  }
}

refresh();
setInterval(refresh,2000);
</script>
</body>
</html>
)rawliteral";

// ============================================================================
// SERVEUR HTTP REST + mDNS (CONFORME À API_SPEC.md)
// ============================================================================
class VoletWebApi {
public:
  void begin(VoletConfig* cfg, ZigbeeProfaluxBridge* zb, SolarScheduler* sched, CC1101Profalux868* cc1101 = nullptr, CloudRelay4G* cloud = nullptr, HeaterScheduler* heaterSched = nullptr) {
    _cfg         = cfg;
    _zb          = zb;
    _sched       = sched;
    _cc1101      = cc1101;
    _cloud       = cloud;
    _heaterSched = heaterSched;

    startMdns();

    // Interface web embarquée
    _server.on("/", HTTP_GET, [this]() { handleRoot(); });

    // Endpoints API REST (GET / POST) + pré-vol CORS (OPTIONS)
    _server.on("/api/status", HTTP_GET, [this]() { handleGetStatus(); });
    _server.on("/api/status", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/control", HTTP_POST, [this]() { handlePostControl(); });
    _server.on("/api/control", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/schedules", HTTP_GET, [this]() { handleGetSchedules(); });
    _server.on("/api/schedules", HTTP_POST, [this]() { handlePostSchedules(); });
    _server.on("/api/schedules", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/config", HTTP_GET, [this]() { handleGetConfig(); });
    _server.on("/api/config", HTTP_POST, [this]() { handlePostConfig(); });
    _server.on("/api/config", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/zigbee/pair", HTTP_POST, [this]() { handlePostZigbeePair(); });
    _server.on("/api/zigbee/pair", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/zigbee/reset", HTTP_POST, [this]() { handlePostZigbeeReset(); });
    _server.on("/api/zigbee/reset", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/zigbee/bind", HTTP_POST, [this]() { handlePostZigbeeBind(); });
    _server.on("/api/zigbee/bind", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/zigbee/leave", HTTP_POST, [this]() { handlePostZigbeeLeave(); });
    _server.on("/api/zigbee/leave", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/logs", HTTP_GET, [this]() { handleGetLogs(); });
    _server.on("/api/logs", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    _server.on("/api/home", HTTP_GET, [this]() { handleGetHome(); });
    _server.on("/api/home", HTTP_POST, [this]() { handlePostHome(); });
    _server.on("/api/home", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    // Endpoints CC1101 868 MHz intégrés (compatibles OpenProfalux /api/shutter)
    _server.on("/api/shutter", HTTP_POST, [this]() { handlePostCC1101Shutter(); });
    _server.on("/api/shutter", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/status", HTTP_GET, [this]() { handleGetCC1101Status(); });
    _server.on("/api/cc1101/status", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/enrol", HTTP_POST, [this]() { handlePostCC1101Enrol(); });
    _server.on("/api/cc1101/enrol", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/diag", HTTP_GET, [this]() { handleGetCC1101Diag(); });
    _server.on("/api/cc1101/diag", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/freq", HTTP_POST, [this]() { handlePostCC1101Freq(); });
    _server.on("/api/cc1101/freq", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/bind-remote", HTTP_POST, [this]() { handlePostCC1101BindRemote(); });
    _server.on("/api/cc1101/bind-remote", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/cc1101/set-pos", HTTP_POST, [this]() { handlePostCC1101SetPos(); });
    _server.on("/api/cc1101/set-pos", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    // Endpoints Chauffage Fil Pilote Zigbee (NodOn SIN-4-FP-21) & Chauffe-eau Shelly
    _server.on("/api/heater", HTTP_POST, [this]() { handlePostHeater(); });
    _server.on("/api/heater", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/shelly", HTTP_POST, [this]() { handlePostShelly(); });
    _server.on("/api/shelly", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    // Endpoints Planning chauffage, Boosts & Retour Vacances
    _server.on("/api/heater-schedules", HTTP_GET, [this]() { handleGetHeaterSchedules(); });
    _server.on("/api/heater-schedules", HTTP_POST, [this]() { handlePostHeaterSchedules(); });
    _server.on("/api/heater-schedules", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/heater/boost", HTTP_POST, [this]() { handlePostHeaterBoost(); });
    _server.on("/api/heater/boost", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/shelly/boost", HTTP_POST, [this]() { handlePostShellyBoost(); });
    _server.on("/api/shelly/boost", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/vacation-config", HTTP_GET, [this]() { handleGetVacationConfig(); });
    _server.on("/api/vacation-config", HTTP_POST, [this]() { handlePostVacationConfig(); });
    _server.on("/api/vacation-config", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });

    // Endpoint OTA sans fil (upload binaire .bin)
    _server.on("/api/ota", HTTP_OPTIONS, [this]() { handleCorsPreflight(); });
    _server.on("/api/ota", HTTP_POST,
      [this]() { handlePostOtaFinish(); },
      [this]() { handlePostOtaUpload(); }
    );

    // Route globale : gère tout OPTIONS CORS inconnu et renvoie 404 JSON sinon
    _server.onNotFound([this]() {
      if (_server.method() == HTTP_OPTIONS) {
        handleCorsPreflight();
        return;
      }
      sendJson(404, "{\"ok\":false,\"error\":\"Endpoint introuvable\"}");
    });

    _server.begin();
    voletLog("info", "Serveur HTTP REST démarré sur le port 80 (CORS activé).");
  }

  void handleClient() {
    _server.handleClient();
    if (_otaRebootPending && static_cast<long>(millis() - _otaRebootAtMs) >= 0) {
      _otaRebootPending = false;
      voletLog("info", "Redémarrage ESP32-C6 après mise à jour OTA...");
      delay(50);
      ESP.restart();
    }
  }

private:
  WebServer _server{80};
  VoletConfig* _cfg = nullptr;
  ZigbeeProfaluxBridge* _zb = nullptr;
  SolarScheduler* _sched = nullptr;
  CC1101Profalux868* _cc1101 = nullptr;
  CloudRelay4G* _cloud = nullptr;
  HeaterScheduler* _heaterSched = nullptr;
  bool _otaOk = false;
  String _otaError;
  bool _otaRebootPending = false;
  unsigned long _otaRebootAtMs = 0;

  void startMdns() {
    if (!_cfg) return;
    String host = _cfg->hostname;
    host.trim();
    if (host.length() == 0) host = MDNS_HOSTNAME;

    MDNS.end();
    if (MDNS.begin(host.c_str())) {
      MDNS.addService("http", "tcp", 80);
      voletLogf("info", "mDNS actif : http://%s.local", host.c_str());
    } else {
      voletLogf("warn", "Impossible de démarrer mDNS pour %s.local", host.c_str());
    }
  }

  void sendCorsHeaders() {
    _server.sendHeader("Access-Control-Allow-Origin", "*");
    _server.sendHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    _server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  }

  void handleCorsPreflight() {
    sendCorsHeaders();
    _server.send(204, "text/plain", "");
  }

  void sendJson(int statusCode, const String& json) {
    sendCorsHeaders();
    _server.send(statusCode, "application/json; charset=utf-8", json);
  }

  // --------------------------------------------------------------------------
  // GET /
  // --------------------------------------------------------------------------
  void handleRoot() {
    sendCorsHeaders();
    _server.send_P(200, "text/html; charset=utf-8", VOLET_EMBEDDED_UI_HTML);
  }

  // --------------------------------------------------------------------------
  // GET /api/status
  // --------------------------------------------------------------------------
  void handleGetStatus() {
    bool wifiOk = (WiFi.status() == WL_CONNECTED);
    String ipStr = wifiOk ? WiFi.localIP().toString() : String("0.0.0.0");
    int rssi = wifiOk ? WiFi.RSSI() : 0;

    bool zbPaired = _zb ? _zb->isPaired() : false;
    bool zbPermit = _zb ? _zb->isPermitJoinActive() : false;
    int zbPermitRem = _zb ? static_cast<int>(_zb->getPermitJoinRemainingSec()) : 0;
    int position = _zb ? _zb->getPosition() : 0;
    int targetPosition = _zb ? _zb->getTargetPosition() : 0;
    bool moving = _zb ? _zb->isMoving() : false;
    String stateStr = _zb ? _zb->getStateString() : String("stopped");

    bool synced = isNtpSynced();
    char timeBuf[16] = "00:00:00";
    char dateBuf[16] = "1970-01-01";
    int dayOfWeek = 0;

    if (synced) {
      time_t now = time(nullptr);
      struct tm tmInfo;
      localtime_r(&now, &tmInfo);
      snprintf(timeBuf, sizeof(timeBuf), "%02d:%02d:%02d",
               tmInfo.tm_hour, tmInfo.tm_min, tmInfo.tm_sec);
      snprintf(dateBuf, sizeof(dateBuf), "%04d-%02d-%02d",
               tmInfo.tm_year + 1900, tmInfo.tm_mon + 1, tmInfo.tm_mday);
      dayOfWeek = tmInfo.tm_wday;
    }

    String sunriseStr = "07:30";
    String sunsetStr  = "19:30";
    if (_sched) {
      _sched->getTodaySolarStrings(sunriseStr, sunsetStr);
    }

    bool vacMode = _sched ? _sched->isVacationMode() : false;
    String nextSchJson = _sched ? _sched->getNextScheduleJson() : String("null");

    double lat = _cfg ? _cfg->latitude : 46.5197;
    double lon = _cfg ? _cfg->longitude : 6.5660;
    String city = _cfg ? _cfg->city : String("Lausanne");
    String zbMode = _cfg ? _cfg->zigbeeMode : String("window_covering");

    String json;
    json.reserve(640);
    json = "{";
    json += "\"device\":\"";          json += jsonEscape(String(DEVICE_NAME));      json += "\",";
    json += "\"board\":\"";           json += jsonEscape(String(BOARD_NAME));       json += "\",";
    json += "\"firmwareVersion\":\""; json += jsonEscape(String(FIRMWARE_VERSION)); json += "\",";
    json += "\"wifiConnected\":";     json += wifiOk ? "true" : "false";            json += ",";
    json += "\"ip\":\"";              json += jsonEscape(ipStr);                    json += "\",";
    json += "\"rssi\":";              json += String(rssi);                         json += ",";
    json += "\"zigbeePaired\":";      json += zbPaired ? "true" : "false";          json += ",";
    json += "\"zigbeeCount\":";       json += String(_zb ? _zb->getPairedCount() : 0); json += ",";
    json += "\"shutters\":";          json += (_zb ? _zb->getShuttersJson() : String("[]")); json += ",";
    json += "\"zigbeePermitJoin\":";  json += zbPermit ? "true" : "false";          json += ",";
    json += "\"zigbeePermitJoinRemainingSec\":"; json += String(zbPermitRem);       json += ",";
    json += "\"zigbeeMode\":\"";      json += jsonEscape(zbMode);                   json += "\",";
    json += "\"position\":";          json += String(position);                     json += ",";
    json += "\"targetPosition\":";    json += String(targetPosition);               json += ",";
    json += "\"state\":\"";           json += jsonEscape(stateStr);                 json += "\",";
    json += "\"moving\":";            json += moving ? "true" : "false";            json += ",";
    json += "\"time\":\"";            json += timeBuf;                              json += "\",";
    json += "\"date\":\"";            json += dateBuf;                              json += "\",";
    json += "\"dayOfWeek\":";         json += String(dayOfWeek);                    json += ",";
    json += "\"ntpSynced\":";         json += synced ? "true" : "false";            json += ",";
    json += "\"solar\":{";
    json += "\"latitude\":";          json += String(lat, 4);                       json += ",";
    json += "\"longitude\":";         json += String(lon, 4);                       json += ",";
    json += "\"city\":\"";            json += jsonEscape(city);                     json += "\",";
    json += "\"sunrise\":\"";         json += jsonEscape(sunriseStr);               json += "\",";
    json += "\"sunset\":\"";          json += jsonEscape(sunsetStr);                json += "\"},";
    json += "\"vacationMode\":";      json += vacMode ? "true" : "false";           json += ",";
    json += "\"nextSchedule\":";      json += nextSchJson;                          json += ",";
    json += "\"cc1101Detected\":";    json += (_cc1101 && _cc1101->isDetected()) ? "true" : "false"; json += ",";
    json += "\"shutters868\":";       json += (_cc1101 ? _cc1101->getShuttersStateJson() : String("[]")); json += ",";
    json += "\"lastRxRemote\":";      json += (_cc1101 ? _cc1101->getLastRxJson() : String("null")); json += ",";
    json += "\"cloudOnline\":";       json += (_cloud && _cloud->isOnline()) ? "true" : "false"; json += ",";
    json += "\"cloudLastHttp\":";     json += String(_cloud ? _cloud->getLastHttpCode() : 0); json += ",";
    json += "\"cloudHandled\":";      json += String(_cloud ? _cloud->getHandledCount() : 0); json += ",";
    json += "\"otaReady\":true,";
    json += "\"uptimeSec\":";         json += String(millis() / 1000UL);
    json += "}";

    sendJson(200, json);
  }

  // --------------------------------------------------------------------------
  // POST /api/control
  // --------------------------------------------------------------------------
  void handlePostControl() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }

    String body = _server.arg("plain");
    String action;
    if (!VoletJson::getString(body, "action", action)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Champ 'action' manquant\"}");
      return;
    }

    int shutterIdx = -1;
    VoletJson::getInt(body, "shutterIndex", shutterIdx);

    bool ok = false;
    if (action == "open") {
      ok = _zb->open(shutterIdx);
      voletLogf("info", "API /api/control : ouverture demandée (volet=%d).", shutterIdx);
    } else if (action == "close") {
      ok = _zb->close(shutterIdx);
      voletLogf("info", "API /api/control : fermeture demandée (volet=%d).", shutterIdx);
    } else if (action == "stop") {
      ok = _zb->stop(shutterIdx);
      voletLogf("info", "API /api/control : arrêt demandé (volet=%d).", shutterIdx);
    } else if (action == "position") {
      int val = 0;
      if (!VoletJson::getInt(body, "value", val) && !VoletJson::getInt(body, "position", val)) {
        sendJson(400, "{\"ok\":false,\"error\":\"Champ 'value' (0-100) manquant\"}");
        return;
      }
      val = constrain(val, 0, 100);
      ok = _zb->setPosition(val, shutterIdx);
      voletLogf("info", "API /api/control : position=%d%% demandée (volet=%d).", val, shutterIdx);
    } else {
      sendJson(400, "{\"ok\":false,\"error\":\"Action invalide (open, close, stop, position)\"}");
      return;
    }

    int pos = _zb->getPosition();
    int targetPos = _zb->getTargetPosition();
    String stateStr = _zb->getStateString();

    String resp = "{\"ok\":";
    resp += ok ? "true" : "false";
    resp += ",\"position\":";
    resp += String(pos);
    resp += ",\"targetPosition\":";
    resp += String(targetPos);
    resp += ",\"state\":\"";
    resp += jsonEscape(stateStr);
    resp += "\"";
    if (!ok) {
      resp += ",\"error\":\"Volet non appairé ou coordinateur Zigbee non prêt\"";
    }
    resp += "}";
    sendJson(ok ? 200 : 503, resp);
  }

  // --------------------------------------------------------------------------
  // GET /api/schedules & POST /api/schedules
  // --------------------------------------------------------------------------
  void handleGetSchedules() {
    if (!_sched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Planificateur indisponible\"}");
      return;
    }
    sendJson(200, _sched->getSchedulesJson());
  }

  void handlePostSchedules() {
    if (!_sched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Planificateur indisponible\"}");
      return;
    }

    String body = _server.arg("plain");
    if (!_sched->updateFromJson(body)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Format JSON des horaires invalide\"}");
      return;
    }

    // Retourne ok:true + l'état complet sauvegardé
    String schedJson = _sched->getSchedulesJson();
    if (schedJson.length() > 1 && schedJson[0] == '{') {
      String resp = "{\"ok\":true," + schedJson.substring(1);
      sendJson(200, resp);
    } else {
      sendJson(200, "{\"ok\":true}");
    }
  }

  // --------------------------------------------------------------------------
  // GET /api/config & POST /api/config
  // --------------------------------------------------------------------------
  String buildConfigJson(bool includeOk) const {
    String json;
    json.reserve(320);
    json = "{";
    if (includeOk) {
      json += "\"ok\":true,";
    }
    json += "\"city\":\"";            json += jsonEscape(_cfg->city);           json += "\",";
    json += "\"latitude\":";          json += String(_cfg->latitude, 4);        json += ",";
    json += "\"longitude\":";         json += String(_cfg->longitude, 4);       json += ",";
    json += "\"timezone\":\"";        json += jsonEscape(_cfg->timezone);       json += "\",";
    json += "\"zigbeeMode\":\"";      json += jsonEscape(_cfg->zigbeeMode);     json += "\",";
    json += "\"invertDirection\":";   json += _cfg->invertDirection ? "true" : "false"; json += ",";
    json += "\"travelTimeSec\":";     json += String(_cfg->travelTimeSec);      json += ",";
    json += "\"hostname\":\"";        json += jsonEscape(_cfg->hostname);       json += "\"";
    json += "}";
    return json;
  }

  void handlePostZigbeeBind() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    int sec = 60;
    VoletJson::getInt(body, "duration", sec);
    if (sec < 10) sec = 10;
    if (sec > 180) sec = 180;
    bool ok = _zb->identifyShutters(static_cast<uint16_t>(sec));
    if (ok) {
      sendJson(200, "{\"ok\":true,\"identifyActive\":true}");
    } else {
      sendJson(400, "{\"ok\":false,\"error\":\"Identify impossible (aucun volet appairé)\"}");
    }
  }

  void handlePostZigbeeLeave() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }
    bool ok = _zb->leaveAllDevices();
    if (ok) {
      sendJson(200, "{\"ok\":true,\"leftRequested\":true}");
    } else {
      sendJson(400, "{\"ok\":false,\"error\":\"Aucun appareil à libérer\"}");
    }
  }

  void handleGetConfig() {
    if (!_cfg) {
      sendJson(503, "{\"ok\":false,\"error\":\"Configuration indisponible\"}");
      return;
    }
    sendJson(200, buildConfigJson(false));
  }

  void handlePostConfig() {
    if (!_cfg) {
      sendJson(503, "{\"ok\":false,\"error\":\"Configuration indisponible\"}");
      return;
    }

    String body = _server.arg("plain");
    body.trim();
    if (body.length() < 2 || body[0] != '{') {
      sendJson(400, "{\"ok\":false,\"error\":\"Format JSON de configuration invalide\"}");
      return;
    }

    String oldHostname = _cfg->hostname;
    String oldTimezone = _cfg->timezone;

    String tmpStr;
    double tmpDbl = 0.0;
    bool tmpBool = false;
    int tmpInt = 0;

    if (VoletJson::getString(body, "city", tmpStr) && tmpStr.length() > 0) {
      _cfg->city = tmpStr;
    }
    if (VoletJson::getDouble(body, "latitude", tmpDbl)) {
      _cfg->latitude = tmpDbl;
    }
    if (VoletJson::getDouble(body, "longitude", tmpDbl)) {
      _cfg->longitude = tmpDbl;
    }
    if (VoletJson::getString(body, "timezone", tmpStr) && tmpStr.length() > 0) {
      _cfg->timezone = tmpStr;
    }
    if (VoletJson::getString(body, "zigbeeMode", tmpStr)) {
      if (tmpStr == "window_covering" || tmpStr == "dimmer") {
        _cfg->zigbeeMode = tmpStr;
      }
    }
    if (VoletJson::getBool(body, "invertDirection", tmpBool)) {
      _cfg->invertDirection = tmpBool;
    }
    if (VoletJson::getInt(body, "travelTimeSec", tmpInt)) {
      _cfg->travelTimeSec = tmpInt;
    }
    if (VoletJson::getString(body, "hostname", tmpStr) && tmpStr.length() > 0) {
      _cfg->hostname = tmpStr;
    }

    sanitizeVoletConfig(*_cfg);
    saveVoletConfig(*_cfg);

    // Applique immédiatement le fuseau horaire POSIX si modifié
    if (_cfg->timezone != oldTimezone) {
      setenv("TZ", _cfg->timezone.c_str(), 1);
      tzset();
      voletLogf("info", "Fuseau horaire mis à jour : %s", _cfg->timezone.c_str());
    }

    // Redémarre mDNS si le hostname a changé
    if (_cfg->hostname != oldHostname) {
      startMdns();
    }

    sendJson(200, buildConfigJson(true));
  }

  // --------------------------------------------------------------------------
  // GET /api/home & POST /api/home (Synchro automatique des pièces & équipements)
  // --------------------------------------------------------------------------
  void handleGetHome() {
    Preferences prefs;
    String saved = "";
    if (prefs.begin("volet_home", true)) {
      saved = prefs.getString("json", "");
      prefs.end();
    }
    if (saved.length() > 2) {
      sendJson(200, saved);
    } else {
      sendJson(200, "{\"ok\":true,\"empty\":true,\"devices\":[]}");
    }
  }

  void handlePostHome() {
    String body = _server.arg("plain");
    if (body.length() < 2 || body.length() > 12000) {
      sendJson(400, "{\"ok\":false,\"error\":\"JSON maison invalide ou trop volumineux\"}");
      return;
    }
    Preferences prefs;
    if (prefs.begin("volet_home", false)) {
      prefs.putString("json", body);
      prefs.end();
      voletLog("info", "Configuration Ma Maison synchronisée en NVS.");
      sendJson(200, "{\"ok\":true,\"saved\":true}");
    } else {
      sendJson(500, "{\"ok\":false,\"error\":\"Erreur NVS volet_home\"}");
    }
  }

  // --------------------------------------------------------------------------
  // POST /api/zigbee/pair & POST /api/zigbee/reset
  // --------------------------------------------------------------------------
  void handlePostZigbeePair() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }

    int durationSec = 120;
    String body = _server.arg("plain");
    if (body.length() > 0) {
      int reqDur = 120;
      if (VoletJson::getInt(body, "durationSec", reqDur)) {
        durationSec = reqDur;
      }
    }
    durationSec = constrain(durationSec, 10, 254);

    bool opened = _zb->openPermitJoin(static_cast<uint16_t>(durationSec));
    if (!opened) {
      sendJson(503, "{\"ok\":false,\"permitJoin\":false,\"durationSec\":0,\"error\":\"Coordinateur Zigbee non prêt\"}");
      return;
    }

    String resp = "{\"ok\":true,\"permitJoin\":true,\"durationSec\":";
    resp += String(durationSec);
    resp += "}";
    sendJson(200, resp);
  }

  void handlePostZigbeeReset() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }

    _zb->resetZigbee();
    voletLog("warn", "Réinitialisation des paramètres Zigbee exécutée (Wi-Fi conservé).");
    sendJson(200, "{\"ok\":true,\"reset\":true}");
  }

  // --------------------------------------------------------------------------
  // CC1101 868 MHz : GET /api/cc1101/status, POST /api/shutter, POST /api/cc1101/enrol
  // --------------------------------------------------------------------------
  void handleGetCC1101Status() {
    bool det = _cc1101 && _cc1101->isDetected();
    String json = "{";
    json += "\"ok\":true,\"detected\":"; json += det ? "true" : "false";
    json += ",\"partnum\":"; json += String(_cc1101 ? _cc1101->getPartnum() : 255);
    json += ",\"version\":"; json += String(_cc1101 ? _cc1101->getVersion() : 255);
    json += ",\"freqKhz\":"; json += String(_cc1101 ? _cc1101->getFreqKhz() : 868425);
    json += ",\"shutters\":[";
    if (_cc1101) {
      for (int i = 0; i < _cc1101->getShutterCount(); ++i) {
        const Pfx868Shutter* sh = _cc1101->getShutter(i);
        if (!sh) continue;
        if (i > 0) json += ",";
        char serHex[16];
        snprintf(serHex, sizeof(serHex), "0x%07X", (unsigned)sh->serial);
        json += "{\"id\":\""; json += jsonEscape(String(sh->id));
        json += "\",\"serial\":\""; json += serHex;
        json += "\",\"counter\":"; json += String(sh->counter);
        json += ",\"enrolled\":"; json += sh->enrolled ? "true" : "false";
        json += "}";
      }
    }
    json += "]}";
    sendJson(200, json);
  }

  void handlePostCC1101Shutter() {
    if (!_cc1101 || !_cc1101->isDetected()) {
      sendJson(503, "{\"ok\":false,\"error\":\"Module CC1101 868 MHz non détecté sur cet ESP32-C6\"}");
      return;
    }
    String body = _server.arg("plain");
    String id, cmd;
    VoletJson::getString(body, "id", id);
    VoletJson::getString(body, "cmd", cmd);
    if (cmd.length() == 0) VoletJson::getString(body, "action", cmd);
    if (id.length() == 0 || cmd.length() == 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètres id et cmd requis\"}");
      return;
    }
    bool ok = _cc1101->sendCommand(id, cmd);
    if (!ok) {
      sendJson(400, "{\"ok\":false,\"error\":\"Volet inconnu ou commande invalide\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"id\":\"") + jsonEscape(id) + "\",\"cmd\":\"" + jsonEscape(cmd) + "\"}");
  }

  void handlePostCC1101Enrol() {
    if (!_cc1101 || !_cc1101->isDetected()) {
      sendJson(503, "{\"ok\":false,\"error\":\"Module CC1101 868 MHz non détecté sur cet ESP32-C6\"}");
      return;
    }
    String body = _server.arg("plain");
    String id;
    VoletJson::getString(body, "id", id);
    if (id.length() == 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètre id requis (Cuisine, AncienBureau, PieceDuFond)\"}");
      return;
    }
    bool ok = _cc1101->emitLearn(id);
    if (!ok) {
      sendJson(400, "{\"ok\":false,\"error\":\"Volet 868 MHz inconnu\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"enrolled\":true,\"id\":\"") + jsonEscape(id) + "\"}");
  }

  void handleGetCC1101Diag() {
    if (!_cc1101) {
      sendJson(503, "{\"ok\":false,\"error\":\"CC1101 indisponible\"}");
      return;
    }
    sendJson(200, _cc1101->runRfDiagnosticJson());
  }

  void handlePostCC1101Freq() {
    if (!_cc1101 || !_cc1101->isDetected()) {
      sendJson(503, "{\"ok\":false,\"error\":\"CC1101 non détecté\"}");
      return;
    }
    int khz = 868425;
    if (!VoletJson::getInt(_server.arg("plain"), "freqKhz", khz) || !_cc1101->setFreqKhz((uint32_t)khz)) {
      sendJson(400, "{\"ok\":false,\"error\":\"freqKhz invalide (ex: 868350, 868400, 868425)\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"freqKhz\":") + String(khz) + "}");
  }

  void handlePostCC1101BindRemote() {
    if (!_cc1101 || !_cc1101->isDetected()) {
      sendJson(503, "{\"ok\":false,\"error\":\"CC1101 non détecté\"}");
      return;
    }
    String body = _server.arg("plain");
    String id, serStr;
    VoletJson::getString(body, "id", id);
    VoletJson::getString(body, "serial", serStr);
    uint32_t ser = serStr.length() > 0 ? (uint32_t)strtoul(serStr.c_str(), nullptr, 0) : 0;
    if (id.length() == 0 || !_cc1101->bindPhysicalRemote(id, ser)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Appuie d'abord sur la télécommande murale puis associe le volet\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"id\":\"") + jsonEscape(id) + "\"}");
  }

  void handlePostCC1101SetPos() {
    if (!_cc1101) {
      sendJson(503, "{\"ok\":false,\"error\":\"CC1101 indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    String id;
    int pos = 100;
    VoletJson::getString(body, "id", id);
    VoletJson::getInt(body, "position", pos);
    if (id.length() == 0 || !_cc1101->setShutterPosition(id, pos)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Volet 868 MHz inconnu\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"id\":\"") + jsonEscape(id) + "\",\"position\":" + String(constrain(pos, 0, 100)) + "}");
  }

  static int parsePilotWireMode(const String& m) {
    String s = m;
    s.toLowerCase();
    if (s == "off" || s == "arret" || s == "0") return 0;
    if (s == "comfort" || s == "confort" || s == "1") return 1;
    if (s == "eco" || s == "2") return 2;
    if (s == "frost" || s == "frost_protection" || s == "hors_gel" || s == "3") return 3;
    if (s == "comfort_1" || s == "comfort_-1" || s == "4") return 4;
    if (s == "comfort_2" || s == "comfort_-2" || s == "5") return 5;
    return -1;
  }

  void handlePostHeater() {
    if (!_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Pont Zigbee indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    String addrStr, modeStr;
    int ep = 1;
    VoletJson::getString(body, "addr", addrStr);
    VoletJson::getString(body, "mode", modeStr);
    VoletJson::getInt(body, "endpoint", ep);
    int mode = parsePilotWireMode(modeStr);
    if (addrStr.length() == 0 || mode < 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètres addr (ex: 0x1234) et mode requis\"}");
      return;
    }
    uint16_t addr = (uint16_t)strtoul(addrStr.c_str(), nullptr, 0);
    bool ok = _zb->setPilotWireMode(addr, (uint8_t)constrain(ep, 1, 240), (uint8_t)mode);
    if (!ok) {
      sendJson(503, "{\"ok\":false,\"error\":\"Échec envoi Zigbee NodOn\"}");
      return;
    }
    sendJson(200, String("{\"ok\":true,\"addr\":\"") + jsonEscape(addrStr) + "\",\"mode\":\"" + jsonEscape(modeStr) + "\"}");
  }

  void handlePostShelly() {
    String body = _server.arg("plain");
    String host;
    bool turnOn = false;
    VoletJson::getString(body, "host", host);
    VoletJson::getBool(body, "on", turnOn);
    if (host.length() == 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètre host requis (ex: http://192.168.1.51)\"}");
      return;
    }
    while (host.endsWith("/")) host.remove(host.length() - 1);
    if (!host.startsWith("http://") && !host.startsWith("https://")) host = String("http://") + host;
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
    voletLogf(ok ? "info" : "warn", "Relais Shelly (%s -> %s) HTTP %d", host.c_str(), turnOn ? "ON" : "OFF", code);
    sendJson(ok ? 200 : 502, String("{\"ok\":") + (ok ? "true" : "false") + ",\"http\":" + String(code) + "}");
  }

  // --------------------------------------------------------------------------
  // OTA SANS FIL : POST /api/ota (upload binaire .bin)
  // --------------------------------------------------------------------------
  void handlePostOtaUpload() {
    HTTPUpload& upload = _server.upload();
    if (upload.status == UPLOAD_FILE_START) {
      _otaOk = false;
      _otaError = "";
      voletLogf("info", "OTA : début réception firmware (%s)", upload.filename.c_str());
      if (!Update.begin(UPDATE_SIZE_UNKNOWN)) {
        _otaError = Update.errorString();
        voletLogf("error", "OTA Update.begin échoué : %s", _otaError.c_str());
      }
    } else if (upload.status == UPLOAD_FILE_WRITE) {
      if (_otaError.length() == 0) {
        if (Update.write(upload.buf, upload.currentSize) != upload.currentSize) {
          _otaError = Update.errorString();
          voletLogf("error", "OTA Update.write échoué : %s", _otaError.c_str());
        }
      }
    } else if (upload.status == UPLOAD_FILE_END) {
      if (_otaError.length() == 0) {
        if (Update.end(true)) {
          _otaOk = true;
          voletLogf("info", "OTA réussi (%u octets). Redémarrage dans 500 ms...", (unsigned)upload.totalSize);
        } else {
          _otaError = Update.errorString();
          voletLogf("error", "OTA Update.end échoué : %s", _otaError.c_str());
        }
      }
    } else if (upload.status == UPLOAD_FILE_ABORTED) {
      Update.abort();
      _otaOk = false;
      _otaError = "Upload OTA interrompu";
      voletLog("warn", "OTA interrompu par le client.");
    }
  }

  void handlePostOtaFinish() {
    if (_otaOk && !Update.hasError()) {
      sendJson(200, "{\"ok\":true,\"rebooting\":true}");
      _otaRebootPending = true;
      _otaRebootAtMs = millis() + 500UL;
    } else {
      String err = _otaError.length() > 0 ? _otaError : String(Update.errorString());
      if (err.length() == 0) err = "Échec de la mise à jour OTA";
      sendJson(500, String("{\"ok\":false,\"error\":\"") + jsonEscape(err) + "\"}");
    }
  }

  // --------------------------------------------------------------------------
  // PLANNING CHAUFFAGE & BOOSTS : /api/heater-schedules, /api/heater/boost
  // --------------------------------------------------------------------------
  void handleGetHeaterSchedules() {
    if (!_heaterSched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Planificateur chauffage indisponible\"}");
      return;
    }
    sendJson(200, _heaterSched->getSchedulesJson());
  }

  void handlePostHeaterSchedules() {
    if (!_heaterSched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Planificateur chauffage indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    if (!_heaterSched->updateSchedulesFromJson(body)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Format JSON du planning chauffage invalide\"}");
      return;
    }
    sendJson(200, _heaterSched->getSchedulesJson());
  }

  void handlePostHeaterBoost() {
    if (!_heaterSched || !_zb) {
      sendJson(503, "{\"ok\":false,\"error\":\"Planificateur chauffage ou Zigbee indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    String addrStr;
    int ep = 1;
    int minutes = 30;
    VoletJson::getString(body, "addr", addrStr);
    VoletJson::getInt(body, "endpoint", ep);
    VoletJson::getInt(body, "minutes", minutes);
    addrStr.trim();
    if (addrStr.length() == 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètre addr requis (ex: 0x1234)\"}");
      return;
    }
    minutes = constrain(minutes, 1, 240);
    ep = constrain(ep, 1, 240);
    uint16_t addr = static_cast<uint16_t>(strtoul(addrStr.c_str(), nullptr, 0));
    bool ok = _heaterSched->startHeaterBoost(addr, static_cast<uint8_t>(ep), minutes);
    if (!ok) {
      sendJson(503, "{\"ok\":false,\"error\":\"Échec envoi Boost Zigbee NodOn\"}");
      return;
    }
    String resp = "{\"ok\":true,\"addr\":\"";
    resp += jsonEscape(addrStr);
    resp += "\",\"endpoint\":";
    resp += String(ep);
    resp += ",\"mode\":\"comfort\",\"minutes\":";
    resp += String(minutes);
    resp += "}";
    sendJson(200, resp);
  }

  // --------------------------------------------------------------------------
  // CHAUFFE-EAU BOOST & RETOUR VACANCES : /api/shelly/boost, /api/vacation-config
  // --------------------------------------------------------------------------
  void handlePostShellyBoost() {
    if (!_heaterSched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Gestionnaire Boost indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    String host;
    int minutes = 60;
    VoletJson::getString(body, "host", host);
    VoletJson::getInt(body, "minutes", minutes);
    host.trim();
    if (host.length() == 0) {
      sendJson(400, "{\"ok\":false,\"error\":\"Paramètre host requis (ex: http://192.168.1.51)\"}");
      return;
    }
    minutes = constrain(minutes, 1, 480);
    int httpCode = -1;
    bool ok = _heaterSched->startShellyBoost(host, minutes, httpCode);
    String resp = "{\"ok\":";
    resp += ok ? "true" : "false";
    resp += ",\"host\":\"";
    resp += jsonEscape(host);
    resp += "\",\"minutes\":";
    resp += String(minutes);
    resp += ",\"http\":";
    resp += String(httpCode);
    resp += "}";
    sendJson(ok ? 200 : 502, resp);
  }

  void handleGetVacationConfig() {
    if (!_heaterSched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Configuration vacances indisponible\"}");
      return;
    }
    sendJson(200, _heaterSched->getVacationConfigJson());
  }

  void handlePostVacationConfig() {
    if (!_heaterSched) {
      sendJson(503, "{\"ok\":false,\"error\":\"Configuration vacances indisponible\"}");
      return;
    }
    String body = _server.arg("plain");
    if (!_heaterSched->updateVacationConfigFromJson(body)) {
      sendJson(400, "{\"ok\":false,\"error\":\"Format JSON de configuration vacances invalide (returnDate: YYYY-MM-DD)\"}");
      return;
    }
    sendJson(200, _heaterSched->getVacationConfigJson());
  }

  // --------------------------------------------------------------------------
  // GET /api/logs
  // --------------------------------------------------------------------------
  void handleGetLogs() {
    sendJson(200, getVoletLogsJson());
  }
};
