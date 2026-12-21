# Contrat Technique Partagé — Volet Profalux ESP32-C6

Ce document définit le contrat exact partagé entre le **Firmware ESP32-C6** (Agents 1 & 2), l'**Application Mobile PWA** (Agents 3 & 4), les **Applications PC Windows/Linux** (Agent 5), la **Notice Illustrée** (Agent 6) et la **Suite QA** (Agent 7).

## 1. Connexion & Découverte
- Hostname mDNS : `http://volet.local` (port `80`)
- Fallback : IP locale affichée sur le Moniteur Série (ex: `http://192.168.1.42`)
- Toutes les réponses API incluent les headers CORS :
  - `Access-Control-Allow-Origin: *`
  - `Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS`
  - `Access-Control-Allow-Headers: Content-Type`

## 2. Endpoints REST API (JSON)

### `GET /api/status`
Retourne l'état complet en temps réel :
```json
{
  "device": "Volet Profalux ESP32-C6",
  "board": "ESP32-C6-DevKitC-1",
  "firmwareVersion": "1.0.0",
  "wifiConnected": true,
  "ip": "192.168.1.42",
  "rssi": -58,
  "zigbeePaired": true,
  "zigbeePermitJoin": false,
  "zigbeePermitJoinRemainingSec": 0,
  "zigbeeMode": "window_covering",
  "position": 100,
  "targetPosition": 100,
  "state": "open",
  "moving": false,
  "time": "15:24:10",
  "date": "2026-12-19",
  "dayOfWeek": 6,
  "ntpSynced": true,
  "solar": {
    "latitude": 46.5197,
    "longitude": 6.5660,
    "city": "Lausanne",
    "sunrise": "08:11",
    "sunset": "16:48"
  },
  "vacationMode": false,
  "nextSchedule": {
    "id": "r2",
    "name": "Fermeture coucher du soleil",
    "time": "16:58",
    "action": "close"
  },
  "uptimeSec": 3600
}
```
Valeurs de `state` : `"open"` (`100%`), `"closed"` (`0%`), `"partial"` (`1-99%`), `"opening"`, `"closing"`, `"stopped"`.
Convention `position` : `0` = complètement fermé (bas), `100` = complètement ouvert (haut).

### `POST /api/control`
Commande le volet immédiatement :
```json
{ "action": "open" }
{ "action": "close" }
{ "action": "stop" }
{ "action": "position", "value": 50 }
```
Réponse : `{ "ok": true, "position": 50, "state": "partial" }`

### `GET /api/schedules`
Retourne la liste des programmations :
```json
{
  "vacationMode": false,
  "schedules": [
    {
      "id": "sch_1",
      "name": "Ouverture semaine",
      "enabled": true,
      "action": "open",
      "position": 100,
      "trigger": "fixed",
      "hour": 7,
      "minute": 30,
      "offsetMin": 0,
      "minTime": "06:30",
      "maxTime": "09:30",
      "days": [1, 2, 3, 4, 5]
    },
    {
      "id": "sch_2",
      "name": "Ouverture week-end",
      "enabled": true,
      "action": "open",
      "position": 100,
      "trigger": "sunrise",
      "hour": 9,
      "minute": 30,
      "offsetMin": 30,
      "minTime": "08:30",
      "maxTime": "10:00",
      "days": [6, 0]
    },
    {
      "id": "sch_3",
      "name": "Fermeture coucher du soleil",
      "enabled": true,
      "action": "close",
      "position": 0,
      "trigger": "sunset",
      "hour": 19,
      "minute": 0,
      "offsetMin": 15,
      "minTime": "17:00",
      "maxTime": "22:00",
      "days": [0, 1, 2, 3, 4, 5, 6]
    }
  ]
}
```
Convention `days` : `0 = Dimanche`, `1 = Lundi`, `2 = Mardi`, `3 = Mercredi`, `4 = Jeudi`, `5 = Vendredi`, `6 = Samedi` (standard JS `Date.getDay()` et C `tm_wday`).
Convention `trigger` : `"fixed"` | `"sunrise"` | `"sunset"`.
Convention `action` : `"open"` | `"close"` | `"position"`.
`offsetMin` : décalage en minutes entre `-120` et `+120` (utilisé pour `sunrise` et `sunset`).
`minTime` / `maxTime` : bornes optionnelles `"HH:MM"` (ex: ne jamais ouvrir avant `07:00` en été).

### `POST /api/schedules`
Remplace et sauvegarde en NVS la configuration complète des horaires (`{ "vacationMode": false, "schedules": [...] }`).

### `GET /api/config` & `POST /api/config`
Lit ou modifie la configuration persistante :
```json
{
  "city": "Lausanne",
  "latitude": 46.5197,
  "longitude": 6.5660,
  "timezone": "CET-1CEST,M3.5.0,M10.5.0/3",
  "zigbeeMode": "window_covering",
  "invertDirection": false,
  "travelTimeSec": 25,
  "hostname": "volet"
}
```
`zigbeeMode` : `"window_covering"` (cluster Zigbee `0x0102`, standard) ou `"dimmer"` (clusters `0x0006`/`0x0008` pour certains moteurs Profalux qui se comportent comme une lampe 0-100%).

### `POST /api/zigbee/pair`
Ouvre le réseau Zigbee pendant `durationSec` secondes (défaut `120`) pour appairer le volet Profalux :
```json
{ "durationSec": 120 }
```
Réponse : `{ "ok": true, "permitJoin": true, "durationSec": 120 }`

### `POST /api/zigbee/reset`
Réinitialise uniquement les infos Zigbee enregistrées sur l'ESP32-C6 (ne touche pas au Wi-Fi).

### `GET /api/logs`
Retourne les 50 dernières lignes de diagnostic (Zigbee, NTP, exécution d'horaires) :
```json
{ "logs": [ { "ts": "15:24:01", "level": "info", "msg": "Zigbee Coordinator prêt" } ] }
```

## 3. Spécificités Profalux CalypsHOME Z300 / ZBL300 (2025)
- Moteur radio Zigbee 3.0 avec télécommande **CalypsOne**.
- Séquence d'appairage CalypsOne : ouvrir le réseau sur l'ESP32-C6 (`POST /api/zigbee/pair`), puis avec un trombone dans le trou **R** au dos de la CalypsOne : **4 appuis courts + 1 appui long de 15 secondes** (le volet fait un petit va-et-vient pour confirmer).
- Fuseau par défaut : Suisse (`CET-1CEST,M3.5.0,M10.5.0/3`), coordonnées par défaut : Lausanne / EPFL (`46.5197`, `6.5660`).
