#!/usr/bin/env node
/**
 * Service 24h/24 Raspberry Pi Zero 2 W :
 *  1. Serveur HTTP local (port 8765) exposant /velux/status, /velux/control, /velux/control-batch
 *  2. Relais 4G persistant ntfy.sh pour piloter les VELUX (volets + fenêtres) sans PC allumé
 *  3. Watchdog 15 min sur l'ESP32-C6 (192.168.1.50) avec alerte ntfy.sh unique par coupure
 */

import http from 'node:http';
import https from 'node:https';
import {
  getBridgeStatus,
  controlVeluxAccessory,
  controlVeluxBatch,
  pairVeluxGateway,
  unpairVeluxGateway,
} from './velux-homekit.mjs';
import { startVeluxScheduler } from './velux-scheduler.mjs';

const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || '0.0.0.0';

const NTFY_STREAM_URL =
  process.env.NTFY_STREAM_URL ||
  'http://ntfy.sh/YOUR_CLOUD_RELAY_TOPIC/json?since=15s';
const NTFY_SECRET = process.env.NTFY_SECRET || 'YOUR_CLOUD_RELAY_SECRET';

const ESP32_STATUS_URL = process.env.ESP32_STATUS_URL || 'http://192.168.1.50/api/status';
const ALERTS_NTFY_URL =
  process.env.ALERTS_NTFY_URL || 'https://ntfy.sh/YOUR_CLOUD_ALERTS_TOPIC';

const WATCHDOG_INTERVAL_MS = 2 * 60 * 1000; // 2 min
const WATCHDOG_OUTAGE_THRESHOLD_MS = 15 * 60 * 1000; // 15 min
const WATCHDOG_HTTP_TIMEOUT_MS = 6000;

const startedAt = Date.now();
let ntfyConnected = false;
let esp32Online = true;
let esp32DownSince = null;
let outageAlertSent = false;

const seenMessageIds = new Set();
function rememberMessageId(id) {
  if (!id) return true;
  if (seenMessageIds.has(id)) return false;
  seenMessageIds.add(id);
  if (seenMessageIds.size > 250) {
    const oldest = seenMessageIds.values().next().value;
    seenMessageIds.delete(oldest);
  }
  return true;
}

function log(scope, msg, extra) {
  const ts = new Date().toISOString();
  if (extra !== undefined) {
    console.log(`[${ts}] [${scope}] ${msg}`, extra);
  } else {
    console.log(`[${ts}] [${scope}] ${msg}`);
  }
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, statusCode, data) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        req.destroy();
        reject(new Error('Corps de requête trop volumineux'));
      }
    });
    req.on('end', () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// 1. Serveur HTTP local (port 8765)
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        service: 'pi-velux-4g-service',
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        ntfyConnected,
        esp32Online,
        esp32DownSince,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/velux/status') {
      const status = await getBridgeStatus();
      sendJson(res, 200, status);
      return;
    }

    if (req.method === 'POST' && pathname === '/velux/control') {
      const body = await readJsonBody(req);
      const result = await controlVeluxAccessory(body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/velux/control-batch') {
      const body = await readJsonBody(req);
      const items = Array.isArray(body) ? body : body.items;
      const result = await controlVeluxBatch(items);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/velux/pair') {
      const body = await readJsonBody(req);
      const result = await pairVeluxGateway(body.pin, body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/velux/unpair') {
      const result = await unpairVeluxGateway();
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 404, { ok: false, error: `Route introuvable : ${pathname}` });
  } catch (err) {
    log('HTTP', `Erreur ${req.method} ${pathname}: ${err?.message || err}`);
    sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
});

// ---------------------------------------------------------------------------
// 2. Relais 4G VELUX (streaming persistant ntfy.sh)
// ---------------------------------------------------------------------------
async function executeVelux4gCommand(payload) {
  const action = String(payload.action || '').trim().toLowerCase();

  if (Array.isArray(payload.items) && payload.items.length > 0) {
    log('VELUX-4G', `Exécution batch (${payload.items.length} éléments)`);
    return await controlVeluxBatch(payload.items);
  }

  if (payload.aid != null) {
    const aid = Number(payload.aid);
    let targetPosIid = payload.targetPosIid != null ? Number(payload.targetPosIid) : null;
    let holdIid = payload.holdIid != null ? Number(payload.holdIid) : null;

    if (targetPosIid == null) {
      const status = await getBridgeStatus();
      const acc = (status.accessories || []).find((a) => Number(a.aid) === aid);
      if (!acc) {
        throw new Error(`Accessoire VELUX aid=${aid} introuvable`);
      }
      targetPosIid = acc.targetPosIid;
      holdIid = acc.holdIid;
    }

    log('VELUX-4G', `Commande aid=${aid} action=${action || 'position'} pos=${payload.position ?? ''}`);
    return await controlVeluxAccessory({
      aid,
      targetPosIid,
      holdIid,
      action: action || 'position',
      position: payload.position,
    });
  }

  const status = await getBridgeStatus();
  const accessories = status.accessories || [];
  if (accessories.length === 0) {
    throw new Error('Aucun accessoire VELUX détecté (passerelle non appairée ou hors ligne)');
  }

  const isWindow = (a) => a.kind === 'window' || /fen[eê]tre/i.test(a.name || '');

  let targets = [];
  let targetAction = 'close';

  if (action === 'close_all') {
    targets = accessories;
    targetAction = 'close';
  } else if (action === 'open_all') {
    targets = accessories;
    targetAction = 'open';
  } else if (action === 'close_windows') {
    targets = accessories.filter(isWindow);
    targetAction = 'close';
  } else if (action === 'open_windows') {
    targets = accessories.filter(isWindow);
    targetAction = 'open';
  } else if (action === 'close_shutters') {
    targets = accessories.filter((a) => !isWindow(a));
    targetAction = 'close';
  } else if (action === 'open_shutters') {
    targets = accessories.filter((a) => !isWindow(a));
    targetAction = 'open';
  } else {
    throw new Error(`Action VELUX 4G inconnue : "${action}"`);
  }

  if (targets.length === 0) {
    log('VELUX-4G', `Aucun accessoire correspondant pour action=${action}`);
    return { ok: true, count: 0 };
  }

  const items = targets.map((a) => ({
    aid: a.aid,
    targetPosIid: a.targetPosIid,
    action: targetAction,
    position: payload.position,
  }));

  log('VELUX-4G', `Action=${action} -> ${items.length} accessoire(s)`);
  return await controlVeluxBatch(items);
}

let ntfyBackoffMs = 3000;
let ntfyReconnectTimer = null;

function scheduleNtfyReconnect(reason) {
  ntfyConnected = false;
  if (ntfyReconnectTimer) return;
  const delay = ntfyBackoffMs;
  ntfyBackoffMs = Math.min(30000, Math.round(ntfyBackoffMs * 1.6));
  log('NTFY', `Déconnecté (${reason}), reconnexion dans ${Math.round(delay / 1000)}s...`);
  ntfyReconnectTimer = setTimeout(() => {
    ntfyReconnectTimer = null;
    connectNtfyStream(NTFY_STREAM_URL);
  }, delay);
}

function handleNtfyLine(rawLine) {
  const line = rawLine.trim();
  if (!line) return;

  let evt;
  try {
    evt = JSON.parse(line);
  } catch {
    return;
  }

  if (evt.event !== 'message' || typeof evt.message !== 'string') return;
  if (!rememberMessageId(evt.id)) return;

  let payload;
  try {
    payload = JSON.parse(evt.message);
  } catch {
    return;
  }

  if (!payload || payload.key !== NTFY_SECRET) return;
  if (payload.target !== 'velux') return;

  executeVelux4gCommand(payload)
    .then((res) => log('VELUX-4G', 'OK', res))
    .catch((err) => log('VELUX-4G', `Échec commande : ${err?.message || err}`));
}

function connectNtfyStream(urlStr, redirectDepth = 0) {
  let urlObj;
  try {
    urlObj = new URL(urlStr);
  } catch (err) {
    log('NTFY', `URL invalide : ${urlStr} (${err.message})`);
    return;
  }

  const transport = urlObj.protocol === 'https:' ? https : http;
  const req = transport.get(
    urlObj,
    {
      headers: {
        'User-Agent': 'VoletProfalux-PiBridge/1.0',
        Accept: 'application/x-ndjson, application/json',
      },
    },
    (res) => {
      if (
        res.statusCode &&
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        redirectDepth < 3
      ) {
        res.resume();
        const nextUrl = new URL(res.headers.location, urlObj).toString();
        connectNtfyStream(nextUrl, redirectDepth + 1);
        return;
      }

      if (res.statusCode !== 200) {
        res.resume();
        scheduleNtfyReconnect(`HTTP ${res.statusCode}`);
        return;
      }

      ntfyConnected = true;
      ntfyBackoffMs = 3000;
      log('NTFY', `Stream connecté sur ${urlObj.toString()}`);

      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          handleNtfyLine(line);
        }
      });

      res.on('end', () => scheduleNtfyReconnect('fin de flux'));
      res.on('close', () => scheduleNtfyReconnect('flux fermé'));
      res.on('error', (err) => scheduleNtfyReconnect(err?.message || 'erreur flux'));
    }
  );

  // ntfy envoie un keepalive toutes les ~45s ; 95s sans trafic = connexion morte
  req.setTimeout(95000, () => {
    req.destroy(new Error('timeout inactivité 95s'));
  });

  req.on('error', (err) => {
    scheduleNtfyReconnect(err?.code || err?.message || 'erreur réseau');
  });
}

// ---------------------------------------------------------------------------
// 3. Watchdog coupure ESP32-C6 (15 min consécutives)
// ---------------------------------------------------------------------------
function pingEsp32(urlStr) {
  return new Promise((resolve) => {
    let urlObj;
    try {
      urlObj = new URL(urlStr);
    } catch {
      resolve(false);
      return;
    }

    const transport = urlObj.protocol === 'https:' ? https : http;
    const req = transport.get(
      urlObj,
      {
        timeout: WATCHDOG_HTTP_TIMEOUT_MS,
        headers: { 'User-Agent': 'VoletProfalux-Watchdog/1.0' },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

function publishOutageAlert(downMinutes) {
  return new Promise((resolve) => {
    let urlObj;
    try {
      urlObj = new URL(ALERTS_NTFY_URL);
    } catch {
      resolve(false);
      return;
    }

    const transport = urlObj.protocol === 'https:' ? https : http;
    const body = `Alerte : l'ESP32-C6 (${ESP32_STATUS_URL}) ne répond plus depuis ${downMinutes} min consécutives (possible coupure Wi-Fi ou courant).`;
    const bodyBuf = Buffer.from(body, 'utf8');

    const req = transport.request(
      urlObj,
      {
        method: 'POST',
        timeout: 8000,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': bodyBuf.length,
          Title: 'Alerte coupure ESP32-C6',
          Priority: 'high',
          Tags: 'warning,electric_plug',
          'User-Agent': 'VoletProfalux-Watchdog/1.0',
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
    req.write(bodyBuf);
    req.end();
  });
}

async function runWatchdogTick() {
  const ok = await pingEsp32(ESP32_STATUS_URL);
  if (ok) {
    if (!esp32Online) {
      log('WATCHDOG', 'ESP32-C6 de nouveau en ligne.');
    }
    esp32Online = true;
    esp32DownSince = null;
    outageAlertSent = false;
    return;
  }

  esp32Online = false;
  if (!esp32DownSince) {
    esp32DownSince = Date.now();
    log('WATCHDOG', `ESP32-C6 injoignable (${ESP32_STATUS_URL}), début du suivi...`);
    return;
  }

  const elapsedMs = Date.now() - esp32DownSince;
  const elapsedMin = Math.round(elapsedMs / 60000);
  log('WATCHDOG', `ESP32-C6 toujours hors ligne (${elapsedMin} min)`);

  if (elapsedMs >= WATCHDOG_OUTAGE_THRESHOLD_MS && !outageAlertSent) {
    const sent = await publishOutageAlert(elapsedMin);
    if (sent) {
      outageAlertSent = true;
      log('WATCHDOG', `Alerte coupure publiée sur ${ALERTS_NTFY_URL}`);
    } else {
      log('WATCHDOG', 'Échec envoi alerte ntfy.sh, nouvelle tentative au prochain cycle');
    }
  }
}

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------
server.listen(PORT, HOST, () => {
  log('BOOT', `Serveur VELUX Pi actif sur http://${HOST}:${PORT}`);
  log('BOOT', `Watchdog ESP32-C6 : ${ESP32_STATUS_URL} (alerte après 15 min)`);
  connectNtfyStream(NTFY_STREAM_URL);
  startVeluxScheduler({
    esp32Base: ESP32_STATUS_URL.replace(/\/api\/status.*$/, ''),
    log: (msg) => log('VELUX-SCHED', msg),
  });
  setTimeout(runWatchdogTick, 10000);
  setInterval(runWatchdogTick, WATCHDOG_INTERVAL_MS);
});

process.on('SIGTERM', () => {
  log('BOOT', 'Arrêt demandé (SIGTERM)');
  server.close(() => process.exit(0));
});

process.on('SIGINT', () => {
  log('BOOT', 'Arrêt demandé (SIGINT)');
  server.close(() => process.exit(0));
});
