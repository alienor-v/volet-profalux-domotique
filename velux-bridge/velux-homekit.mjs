// Pont HomeKit local (HAP-IP Wi-Fi) pour passerelle VELUX ACTIVE (KIX 300 / KIG 300)
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HttpClientModule = require('./node_modules/hap-controller/lib/transport/ip/http-client.js');
const HttpClient = HttpClientModule.default || HttpClientModule;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PAIRING_FILE = path.join(__dirname, 'pairing.json');

const UUID_ACCESSORY_INFO = '0000003E-0000-1000-8000-0026BB765291';
const UUID_WINDOW_COVERING = '0000008C-0000-1000-8000-0026BB765291';
const UUID_WINDOW = '0000008B-0000-1000-8000-0026BB765291';

const CHAR_NAME = '00000023-0000-1000-8000-0026BB765291';
const CHAR_MODEL = '00000021-0000-1000-8000-0026BB765291';
const CHAR_SERIAL = '00000030-0000-1000-8000-0026BB765291';
const CHAR_CURRENT_POS = '0000006D-0000-1000-8000-0026BB765291';
const CHAR_TARGET_POS = '0000007C-0000-1000-8000-0026BB765291';
const CHAR_HOLD_POS = '0000006F-0000-1000-8000-0026BB765291';
const CHAR_POS_STATE = '00000072-0000-1000-8000-0026BB765291';

function normUuid(u) {
  return String(u || '').toUpperCase();
}

export function formatHomeKitPin(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length !== 8) {
    throw new Error('Le code HomeKit doit contenir exactement 8 chiffres (ex: 123-45-678).');
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5, 8)}`;
}

function loadPairingRecord() {
  try {
    if (!fs.existsSync(PAIRING_FILE)) return null;
    return JSON.parse(fs.readFileSync(PAIRING_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function savePairingRecord(rec) {
  fs.writeFileSync(PAIRING_FILE, JSON.stringify(rec, null, 2), 'utf8');
}

function encodeDnsName(name) {
  const bufs = [];
  for (const p of name.split('.')) {
    const b = Buffer.from(p, 'utf8');
    bufs.push(Buffer.from([b.length]), b);
  }
  bufs.push(Buffer.from([0]));
  return Buffer.concat(bufs);
}

function readDnsName(buf, offset) {
  const labels = [];
  let jumped = false;
  let origOffset = offset;
  let guard = 0;
  while (offset < buf.length && guard++ < 64) {
    const len = buf[offset];
    if (len === 0) {
      offset += 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      const ptr = ((len & 0x3f) << 8) | buf[offset + 1];
      if (!jumped) origOffset = offset + 2;
      offset = ptr;
      jumped = true;
    } else {
      offset += 1;
      labels.push(buf.slice(offset, offset + len).toString('utf8'));
      offset += len;
    }
  }
  return { name: labels.join('.'), nextOffset: jumped ? origOffset : offset };
}

export function discoverVeluxGateway(timeoutMs = 2600) {
  return new Promise((resolve) => {
    const MDNS_ADDR = '224.0.0.251';
    const MDNS_PORT = 5353;
    const found = new Map();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    socket.on('error', () => { /* ignore */ });

    socket.on('message', (msg, rinfo) => {
      try {
        if (msg.length < 12) return;
        const qdcount = msg.readUInt16BE(4);
        const total = msg.readUInt16BE(6) + msg.readUInt16BE(8) + msg.readUInt16BE(10);
        let offset = 12;
        for (let i = 0; i < qdcount; i++) {
          offset = readDnsName(msg, offset).nextOffset + 4;
        }
        if (!found.has(rinfo.address)) {
          found.set(rinfo.address, { ip: rinfo.address, port: null, names: new Set(), txt: {} });
        }
        const entry = found.get(rinfo.address);
        for (let i = 0; i < total && offset + 10 <= msg.length; i++) {
          offset = readDnsName(msg, offset).nextOffset;
          const type = msg.readUInt16BE(offset);
          const rdlen = msg.readUInt16BE(offset + 8);
          offset += 10;
          if (offset + rdlen > msg.length) break;
          if (type === 12) {
            entry.names.add(readDnsName(msg, offset).name);
          } else if (type === 33 && rdlen >= 6) {
            entry.port = msg.readUInt16BE(offset + 4);
            entry.names.add(readDnsName(msg, offset + 6).name);
          } else if (type === 16) {
            let p = offset;
            const end = offset + rdlen;
            while (p < end) {
              const l = msg[p++];
              if (l > 0 && p + l <= end) {
                const kv = msg.slice(p, p + l).toString('utf8');
                const eq = kv.indexOf('=');
                if (eq > 0) entry.txt[kv.slice(0, eq)] = kv.slice(eq + 1).replace(/\0/g, '');
              }
              p += l;
            }
          }
          offset += rdlen;
        }
      } catch { /* ignore */ }
    });

    socket.bind(0, () => {
      try { socket.addMembership(MDNS_ADDR); } catch { /* ok */ }
      const query = Buffer.concat([
        Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
        encodeDnsName('_hap._tcp.local'),
        Buffer.from([0x00, 0x0c, 0x00, 0x01]),
      ]);
      socket.send(query, MDNS_PORT, MDNS_ADDR);
      setTimeout(() => {
        try { socket.send(query, MDNS_PORT, MDNS_ADDR); } catch { /* ok */ }
      }, 700);
    });

    setTimeout(() => {
      try { socket.close(); } catch { /* ok */ }
      const all = Array.from(found.values()).map((e) => {
        const names = Array.from(e.names);
        const md = (e.txt.md || '').trim();
        const sf = String(e.txt.sf ?? '');
        const isVelux = /velux/i.test(md) || names.some((n) => /velux/i.test(n));
        return {
          ip: e.ip,
          port: e.port || 5001,
          id: e.txt.id || '',
          model: md || names[0] || 'HomeKit Gateway',
          sf,
          readyToPair: sf === '1',
          pairedElsewhere: sf === '0',
          isVelux,
          names,
        };
      });
      const velux = all.find((x) => x.isVelux) || all[0] || null;
      resolve({ gateway: velux, all });
    }, timeoutMs);
  });
}

function parseVeluxAccessories(db) {
  const results = [];
  for (const acc of db?.accessories || []) {
    let accName = `VELUX #${acc.aid}`;
    let accModel = '';
    let accSerial = '';

    for (const svc of acc.services || []) {
      if (normUuid(svc.type) === UUID_ACCESSORY_INFO) {
        for (const ch of svc.characteristics || []) {
          const t = normUuid(ch.type);
          if (t === CHAR_NAME && ch.value) accName = String(ch.value).trim();
          if (t === CHAR_MODEL && ch.value) accModel = String(ch.value).trim();
          if (t === CHAR_SERIAL && ch.value) accSerial = String(ch.value).trim();
        }
      }
    }

    for (const svc of acc.services || []) {
      const stype = normUuid(svc.type);
      if (stype !== UUID_WINDOW_COVERING && stype !== UUID_WINDOW) continue;
      let svcName = accName;
      let currentPosIid = null;
      let targetPosIid = null;
      let holdIid = null;
      let position = 0;
      let targetPosition = 0;
      let posState = 2;

      for (const ch of svc.characteristics || []) {
        const t = normUuid(ch.type);
        if (t === CHAR_NAME && ch.value) svcName = String(ch.value).trim();
        if (t === CHAR_CURRENT_POS) {
          currentPosIid = ch.iid;
          position = Number(ch.value ?? 0);
        }
        if (t === CHAR_TARGET_POS) {
          targetPosIid = ch.iid;
          targetPosition = Number(ch.value ?? position);
        }
        if (t === CHAR_HOLD_POS) holdIid = ch.iid;
        if (t === CHAR_POS_STATE) posState = Number(ch.value ?? 2);
      }

      if (targetPosIid != null) {
        results.push({
          key: `${acc.aid}:${targetPosIid}`,
          aid: acc.aid,
          name: svcName || accName,
          model: accModel,
          serial: accSerial,
          kind: stype === UUID_WINDOW ? 'window' : 'shutter',
          currentPosIid,
          targetPosIid,
          holdIid,
          position,
          targetPosition,
          moving: posState !== 2,
        });
      }
    }
  }
  return results;
}

let veluxOpQueue = Promise.resolve();
function enqueueVeluxOp(fn, timeoutMs = 8000) {
  const runWithTimeout = () => new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Timeout passerelle VELUX (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);
    Promise.resolve()
      .then(fn)
      .then(
        (val) => { if (!settled) { settled = true; clearTimeout(timer); resolve(val); } },
        (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } }
      );
  });
  const next = veluxOpQueue.then(runWithTimeout, runWithTimeout);
  veluxOpQueue = next.catch(() => {});
  return next;
}

const lastKnownPos = new Map();
const motionState = new Map();
const FULL_TRAVEL_MS = 22000;

function estimateLivePos(aid) {
  const m = motionState.get(aid);
  if (!m) return lastKnownPos.get(aid);
  const elapsed = Date.now() - m.startedAt;
  const delta = m.toPos - m.fromPos;
  if (delta === 0) return m.toPos;
  const travelMs = Math.max(2000, (Math.abs(delta) / 100) * FULL_TRAVEL_MS);
  const progress = Math.max(0, Math.min(1, elapsed / travelMs));
  return Math.round(m.fromPos + delta * progress);
}

function recordMotion(aid, targetPct) {
  const prev = estimateLivePos(aid);
  const fromPos = Number.isFinite(prev) ? prev : (targetPct >= 50 ? 0 : 100);
  motionState.set(aid, { fromPos, toPos: targetPct, startedAt: Date.now() });
}

function createClientFromRecord(rec) {
  return new HttpClient(rec.deviceId, rec.ip, rec.port, rec.pairingData, {
    usePersistentConnections: false,
  });
}

let statusCache = null;
let statusCacheAt = 0;
let statusInFlight = null;
const STATUS_CACHE_TTL_MS = 5000;

function overlayLiveMotion(result) {
  if (!result || !Array.isArray(result.accessories)) return result;
  const now = Date.now();
  return {
    ...result,
    accessories: result.accessories.map((a) => {
      const m = motionState.get(a.aid);
      if (!m) return a;
      const elapsed = now - m.startedAt;
      const est = estimateLivePos(a.aid);
      if (elapsed > 26000 || est === m.toPos) {
        // Une fois la course finie, on cale la position finale jusqu'au prochain refresh passerelle
        a.position = m.toPos;
        a.targetPosition = m.toPos;
        a.moving = false;
        if (elapsed > 30000) {
          motionState.delete(a.aid);
          statusCacheAt = 0;
        }
        return a;
      }
      return {
        ...a,
        position: Number.isFinite(est) ? est : a.position,
        targetPosition: m.toPos,
        moving: true,
      };
    }),
  };
}

export async function getBridgeStatus({ force = false } = {}) {
  const now = Date.now();
  if (!force && statusCache && (now - statusCacheAt) < STATUS_CACHE_TTL_MS) {
    return overlayLiveMotion(statusCache);
  }
  // Stale-while-revalidate : si un cache récent (< 90s) existe, on répond immédiatement
  // au téléphone sans le faire attendre et on rafraîchit en arrière-plan !
  if (!force && statusCache && (now - statusCacheAt) < 90_000) {
    if (!statusInFlight) {
      getBridgeStatus({ force: true }).catch(() => {});
    }
    return overlayLiveMotion(statusCache);
  }
  if (statusInFlight) {
    const res = await statusInFlight;
    return overlayLiveMotion(res);
  }

  statusInFlight = enqueueVeluxOp(async () => {
    const rec = loadPairingRecord();
    let gwInfo = rec ? { ip: rec.ip, port: rec.port, id: rec.deviceId, model: 'VELUX Gateway' } : null;
    let accessories = [];
    let online = false;
    let error = null;

    if (rec) {
      try {
        const client = createClientFromRecord(rec);
        const db = await client.getAccessories();
        accessories = parseVeluxAccessories(db);
        for (const a of accessories) {
          lastKnownPos.set(a.aid, a.position);
        }
        online = true;
      } catch (err) {
        error = err?.message || String(err);
        // En cas d'échec (IP changée ?), relance une découverte mDNS rapide
        try {
          const disc = await discoverVeluxGateway(1500);
          if (disc.gateway && disc.gateway.ip && disc.gateway.ip !== rec.ip) {
            rec.ip = disc.gateway.ip;
            rec.port = disc.gateway.port || rec.port;
            savePairingRecord(rec);
            gwInfo = disc.gateway;
          }
        } catch { /* ignore */ }
      }
    } else {
      const disc = await discoverVeluxGateway(1500);
      gwInfo = disc.gateway || null;
    }

    const res = {
      ok: true,
      paired: Boolean(rec),
      online,
      gateway: gwInfo,
      accessories,
      error,
    };
    if (online) {
      statusCache = res;
      statusCacheAt = Date.now();
    }
    return res;
  }).finally(() => {
    statusInFlight = null;
  });

  const fresh = await statusInFlight;
  return overlayLiveMotion(fresh);
}

export async function pairVeluxGateway(pinRaw, overrides = {}) {
  const pin = formatHomeKitPin(pinRaw);
  const disc = await discoverVeluxGateway(2200);
  const gw = disc.gateway;
  const ip = overrides.ip || gw?.ip;
  const port = Number(overrides.port || gw?.port || 5001);
  const deviceId = overrides.id || gw?.id;

  if (!ip || !deviceId) {
    throw new Error('Passerelle VELUX introuvable sur le Wi-Fi local. Vérifie que le PC est sur le même Wi-Fi.');
  }
  if (gw && gw.pairedElsewhere) {
    throw new Error(
      "La passerelle VELUX est encore liée à l'appli Apple « Maison » (sf=0). Supprime le pont VELUX Gateway dans l'appli Apple Maison puis réessaie !"
    );
  }

  const client = new HttpClient(deviceId, ip, port, undefined, { usePersistentConnections: false });
  await client.pairSetup(pin);
  const pairingData = client.getLongTermData();
  const rec = {
    deviceId,
    ip,
    port,
    pairedAt: new Date().toISOString(),
    pairingData,
  };
  savePairingRecord(rec);

  const verifiedClient = createClientFromRecord(rec);
  const db = await verifiedClient.getAccessories();
  const accessories = parseVeluxAccessories(db);

  return {
    ok: true,
    paired: true,
    gateway: { ip, port, id: deviceId, model: gw?.model || 'VELUX Gateway' },
    accessories,
  };
}

export async function controlVeluxAccessory({ aid, targetPosIid, holdIid, action, position }) {
  return enqueueVeluxOp(async () => {
    const rec = loadPairingRecord();
    if (!rec) {
      throw new Error("Passerelle VELUX non appairée. Entre d'abord le code à 8 chiffres.");
    }
    const client = createClientFromRecord(rec);
    const aId = Number(aid);

    if (action === 'stop') {
      if (holdIid != null) {
        await client.setCharacteristics({ [`${aId}.${holdIid}`]: true });
        motionState.delete(aId);
        return { ok: true, stopped: true };
      }

      // Lecture rapide des caractéristiques en direct (CurrentPosition=10, TargetPosition=11, PositionState=12)
      let curPos = null;
      let posState = 2;
      try {
        const res = await client.getCharacteristics([`${aId}.10`, `${aId}.11`, `${aId}.12`]);
        const list = res?.characteristics || [];
        const cCur = list.find((c) => c.iid === 10);
        const cSt = list.find((c) => c.iid === 12);
        if (cCur && cCur.value != null) curPos = Math.round(Number(cCur.value));
        if (cSt && cSt.value != null) posState = Number(cSt.value);
      } catch {
        const db = await client.getAccessories();
        const match = parseVeluxAccessories(db).find((x) => x.aid === aId && x.targetPosIid === Number(targetPosIid));
        if (match) {
          curPos = match.position;
          posState = match.moving ? 1 : 2;
        }
      }

      const m = motionState.get(aId);
      let stopPos = curPos;

      if (m && (Date.now() - m.startedAt) < 40000) {
        const elapsed = Date.now() - m.startedAt;
        const estPos = estimateLivePos(aId);
        const dir = Math.sign(m.toPos - m.fromPos);
        const curStillAtStart = curPos == null || Math.abs(curPos - m.fromPos) <= 2;

        if (curStillAtStart && elapsed >= 350 && dir !== 0) {
          // La passerelle VELUX n'a pas encore rafraîchi CurrentPosition :
          // on utilise l'estimation temporelle (jamais la position de départ !)
          stopPos = estPos;
          if (Math.abs(stopPos - m.fromPos) < 4) {
            stopPos = Math.max(0, Math.min(100, m.fromPos + dir * 4));
          }
        } else if (curPos != null && dir !== 0) {
          // CurrentPosition a déjà bougé : +2% dans le sens du mouvement pour éviter tout retour arrière
          stopPos = Math.max(0, Math.min(100, curPos + dir * 2));
        }
      } else if (curPos != null) {
        if (posState === 1) stopPos = Math.min(100, curPos + 2);
        else if (posState === 0) stopPos = Math.max(0, curPos - 2);
      }

      if (stopPos != null) {
        stopPos = Math.max(0, Math.min(100, Math.round(stopPos)));
        await client.setCharacteristics({ [`${aId}.${Number(targetPosIid)}`]: stopPos });
        lastKnownPos.set(aId, stopPos);
        motionState.delete(aId);
        return { ok: true, aid: aId, position: stopPos, stopped: true };
      }
      motionState.delete(aId);
      return { ok: true, stopped: true };
    }

    const pct =
      action === 'open'
        ? 100
        : action === 'close'
          ? 0
          : Math.max(0, Math.min(100, Math.round(Number(position ?? 0))));

    recordMotion(aId, pct);
    statusCacheAt = 0;
    await client.setCharacteristics({ [`${aId}.${Number(targetPosIid)}`]: pct });
    return { ok: true, aid: aId, targetPosIid: Number(targetPosIid), position: pct };
  });
}

export async function controlVeluxBatch(items = []) {
  return enqueueVeluxOp(async () => {
    const rec = loadPairingRecord();
    if (!rec) {
      throw new Error("Passerelle VELUX non appairée.");
    }
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: true, count: 0 };
    }
    const client = createClientFromRecord(rec);
    const chars = {};
    for (const it of items) {
      const aId = Number(it.aid);
      const iid = Number(it.targetPosIid);
      if (!Number.isFinite(aId) || !Number.isFinite(iid)) continue;
      const pct =
        it.action === 'open'
          ? 100
          : it.action === 'close'
            ? 0
            : Math.max(0, Math.min(100, Math.round(Number(it.position ?? 0))));
      chars[`${aId}.${iid}`] = pct;
      recordMotion(aId, pct);
    }
    if (Object.keys(chars).length > 0) {
      statusCacheAt = 0;
      await client.setCharacteristics(chars);
    }
    return { ok: true, count: Object.keys(chars).length };
  });
}

export async function unpairVeluxGateway() {
  const rec = loadPairingRecord();
  if (rec) {
    try {
      const client = createClientFromRecord(rec);
      const id = rec.pairingData?.iOSDevicePairingID;
      if (id) await client.removePairing(id);
    } catch { /* ignore if unreachable */ }
    try { fs.unlinkSync(PAIRING_FILE); } catch { /* ignore */ }
  }
  return { ok: true, paired: false };
}
