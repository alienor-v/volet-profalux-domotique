// Relais 4G / Wi-Fi Invité persistant (ntfy.sh) pour piloter les VELUX via le PC ou le Raspberry Pi
import http from 'node:http';
import https from 'node:https';
import {
  getBridgeStatus,
  controlVeluxAccessory,
  controlVeluxBatch,
} from './velux-homekit.mjs';

const DEFAULT_NTFY_STREAM_URL =
  process.env.NTFY_STREAM_URL ||
  'http://ntfy.sh/YOUR_CLOUD_RELAY_TOPIC/json?since=15s';
const DEFAULT_NTFY_SECRET = process.env.NTFY_SECRET || 'YOUR_CLOUD_RELAY_SECRET';

export function startVeluxCloudRelay(options = {}) {
  const streamUrl = options.streamUrl || DEFAULT_NTFY_STREAM_URL;
  const secret = options.secret || DEFAULT_NTFY_SECRET;
  const logFn = typeof options.log === 'function'
    ? options.log
    : (msg) => console.log(`[VELUX-4G] ${msg}`);

  const seenIds = new Set();
  let backoffMs = 3000;
  let reconnectTimer = null;

  function remember(id) {
    if (!id) return true;
    if (seenIds.has(id)) return false;
    seenIds.add(id);
    if (seenIds.size > 250) {
      const oldest = seenIds.values().next().value;
      seenIds.delete(oldest);
    }
    return true;
  }

  async function executePayload(payload) {
    const action = String(payload.action || '').trim().toLowerCase();

    if (Array.isArray(payload.items) && payload.items.length > 0) {
      logFn(`Exécution batch (${payload.items.length} éléments)`);
      return await controlVeluxBatch(payload.items);
    }

    if (payload.aid != null) {
      const aid = Number(payload.aid);
      let targetPosIid = payload.targetPosIid != null ? Number(payload.targetPosIid) : null;
      let holdIid = payload.holdIid != null ? Number(payload.holdIid) : null;
      if (targetPosIid == null) {
        const st = await getBridgeStatus();
        const acc = (st.accessories || []).find((a) => Number(a.aid) === aid);
        if (!acc) throw new Error(`Accessoire VELUX aid=${aid} introuvable`);
        targetPosIid = acc.targetPosIid;
        holdIid = acc.holdIid;
      }
      logFn(`Commande aid=${aid} action=${action || 'position'} pos=${payload.position ?? ''}`);
      return await controlVeluxAccessory({
        aid,
        targetPosIid,
        holdIid,
        action: action || 'position',
        position: payload.position,
      });
    }

    const st = await getBridgeStatus();
    const accessories = st.accessories || [];
    const isWindow = (a) => a.kind === 'window' || /fen[eê]tre|window/i.test(a.name || '');
    let targets = [];
    let targetAction = 'close';

    if (action === 'close_all') { targets = accessories; targetAction = 'close'; }
    else if (action === 'open_all') { targets = accessories; targetAction = 'open'; }
    else if (action === 'close_windows') { targets = accessories.filter(isWindow); targetAction = 'close'; }
    else if (action === 'open_windows') { targets = accessories.filter(isWindow); targetAction = 'open'; }
    else if (action === 'close_shutters') { targets = accessories.filter((a) => !isWindow(a)); targetAction = 'close'; }
    else if (action === 'open_shutters') { targets = accessories.filter((a) => !isWindow(a)); targetAction = 'open'; }
    else return { ok: false, error: `Action VELUX inconnue: ${action}` };

    if (targets.length === 0) return { ok: true, count: 0 };
    return await controlVeluxBatch(targets.map((a) => ({
      aid: a.aid,
      targetPosIid: a.targetPosIid,
      action: targetAction,
      position: payload.position,
    })));
  }

  function scheduleReconnect(reason) {
    if (reconnectTimer) return;
    const delay = backoffMs;
    backoffMs = Math.min(30000, Math.round(backoffMs * 1.6));
    logFn(`Déconnecté (${reason}), reconnexion dans ${Math.round(delay / 1000)}s...`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect(streamUrl, 0);
    }, delay);
  }

  function handleLine(rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    let evt;
    try { evt = JSON.parse(line); } catch { return; }
    if (evt.event !== 'message' || typeof evt.message !== 'string') return;
    if (!remember(evt.id)) return;
    let payload;
    try { payload = JSON.parse(evt.message); } catch { return; }
    if (!payload || payload.key !== secret || payload.target !== 'velux') return;
    executePayload(payload)
      .then(() => logFn('Commande VELUX exécutée via relais 4G/Invité'))
      .catch((err) => logFn(`Échec commande : ${err?.message || err}`));
  }

  function connect(urlStr, redirectDepth = 0) {
    let urlObj;
    try { urlObj = new URL(urlStr); } catch { return; }
    const transport = urlObj.protocol === 'https:' ? https : http;
    const req = transport.get(
      urlObj,
      { headers: { 'User-Agent': 'VoletProfalux-VeluxRelay/1.0', Accept: 'application/x-ndjson, application/json' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectDepth < 3) {
          res.resume();
          connect(new URL(res.headers.location, urlObj).toString(), redirectDepth + 1);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          scheduleReconnect(`HTTP ${res.statusCode}`);
          return;
        }
        backoffMs = 3000;
        logFn('Relais 4G / Wi-Fi Invité VELUX connecté');
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buf += chunk;
          let idx;
          while ((idx = buf.indexOf('\n')) !== -1) {
            handleLine(buf.slice(0, idx));
            buf = buf.slice(idx + 1);
          }
        });
        res.on('end', () => scheduleReconnect('fin de flux'));
        res.on('close', () => scheduleReconnect('flux fermé'));
        res.on('error', (err) => scheduleReconnect(err?.message || 'erreur flux'));
      }
    );
    req.setTimeout(95000, () => req.destroy(new Error('timeout 95s')));
    req.on('error', (err) => scheduleReconnect(err?.code || err?.message || 'erreur réseau'));
  }

  connect(streamUrl, 0);
}
