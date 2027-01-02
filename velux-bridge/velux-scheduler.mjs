// Planificateur automatique pour les volets VELUX synchronisé avec les horaires de l'ESP32-C6
import { getBridgeStatus, controlVeluxBatch } from './velux-homekit.mjs';

const DEFAULT_ESP32_BASE = process.env.ESP32_BASE_URL || 'http://192.168.1.50';

function parseHHMM(str) {
  if (!str || typeof str !== 'string') return -1;
  const parts = str.split(':');
  if (parts.length !== 2) return -1;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

function clampMinutes(m) {
  return Math.max(0, Math.min(1439, Math.round(m)));
}

function formatHHMM(totalMin) {
  const c = clampMinutes(totalMin);
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
}

export function computeRuleMinuteForDay(rule, sunriseMin, sunsetMin) {
  let minuteOfDay = 0;
  if (rule.trigger === 'sunrise') {
    minuteOfDay = sunriseMin + (Number(rule.offsetMin) || 0);
  } else if (rule.trigger === 'sunset') {
    minuteOfDay = sunsetMin + (Number(rule.offsetMin) || 0);
  } else {
    minuteOfDay = (Number(rule.hour) || 0) * 60 + (Number(rule.minute) || 0);
  }

  let minBound = parseHHMM(rule.minTime);
  let maxBound = parseHHMM(rule.maxTime);
  if (minBound >= 0 && maxBound >= 0 && minBound > maxBound) {
    minBound = -1;
    maxBound = -1;
  }
  if (minBound >= 0 && minuteOfDay < minBound) minuteOfDay = minBound;
  if (maxBound >= 0 && minuteOfDay > maxBound) minuteOfDay = maxBound;
  return clampMinutes(minuteOfDay);
}

async function fetchJson(url, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function startVeluxScheduler(options = {}) {
  const esp32Base = String(options.esp32Base || DEFAULT_ESP32_BASE).replace(/\/+$/, '');
  const logFn = typeof options.log === 'function'
    ? options.log
    : (msg) => console.log(`[VELUX-SCHED] ${msg}`);

  let cachedSchedules = null;
  let cachedSolar = { sunrise: '08:00', sunset: '18:00', latitude: 46.0342, longitude: 6.1072 };
  let lastSyncMs = 0;
  let lastCheckedMinuteKey = -1;

  // Vérification météo anti-gel (Open-Meteo / Météo-France AROME HD 1.3 km)
  // Bloque l'ouverture auto des VELUX si T <= +2°C, min 3 dernières heures <= 0°C, ou neige/verglas
  const FREEZE_CODES = new Set([56, 57, 66, 67, 71, 73, 75, 77, 85, 86]);
  async function checkFrostGuard() {
    const lat = Number(cachedSolar.latitude) || 46.0342;
    const lon = Number(cachedSolar.longitude) || 6.1072;
    const url = `http://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&hourly=temperature_2m&past_hours=4&forecast_hours=1&timezone=auto`;
    try {
      const data = await fetchJson(url, 5000);
      const curTemp = Number(data?.current?.temperature_2m);
      const wCode = Number(data?.current?.weather_code || 0);
      const hourlyTemps = Array.isArray(data?.hourly?.temperature_2m)
        ? data.hourly.temperature_2m.map(Number).filter(Number.isFinite)
        : [];
      const minRecent = hourlyTemps.length > 0 ? Math.min(...hourlyTemps) : curTemp;

      const isSnowOrIce = FREEZE_CODES.has(wCode);
      const isTooColdNow = Number.isFinite(curTemp) && curTemp <= 2.0;
      const frozeRecently = Number.isFinite(minRecent) && minRecent <= 0.0;
      const blocked = isTooColdNow || frozeRecently || isSnowOrIce;

      return {
        blocked,
        curTemp: Number.isFinite(curTemp) ? curTemp : null,
        minRecent: Number.isFinite(minRecent) ? minRecent : null,
        isSnowOrIce,
        reason: isSnowOrIce
          ? `neige/verglas (code ${wCode})`
          : isTooColdNow
            ? `T=${curTemp.toFixed(1)}°C (<= +2°C)`
            : frozeRecently
              ? `gel récent min=${minRecent.toFixed(1)}°C (<= 0°C)`
              : 'OK',
      };
    } catch {
      // Si météo temporairement injoignable, on ne bloque pas aveuglément
      return { blocked: false, curTemp: null, minRecent: null, isSnowOrIce: false, reason: 'météo indisponible' };
    }
  }

  async function syncFromEsp32() {
    try {
      const [schedData, statusData] = await Promise.all([
        fetchJson(`${esp32Base}/api/schedules`),
        fetchJson(`${esp32Base}/api/status`),
      ]);
      if (schedData && Array.isArray(schedData.schedules)) {
        cachedSchedules = schedData;
      }
      if (statusData?.solar?.sunrise && statusData?.solar?.sunset) {
        cachedSolar = statusData.solar;
      }
      lastSyncMs = Date.now();
    } catch {
      // Conserve le dernier planning connu si l'ESP32 est momentanément occupé
    }
  }

  async function executeVeluxRule(rule) {
    const status = await getBridgeStatus();
    const accessories = Array.isArray(status?.accessories) ? status.accessories : [];
    if (accessories.length === 0) {
      logFn(`Règle "${rule.name}" ignorée : aucun accessoire VELUX détecté.`);
      return;
    }

    const isWindow = (a) => a.kind === 'window' || /fen[eê]tre|window/i.test(a.name || '');
    const action = String(rule.action || '').toLowerCase();

    // Sécurité Anti-Gel : bloque toute ouverture automatique des VELUX s'il gèle, a gelé récemment ou neige
    if (action === 'open' || (action === 'position' && Number(rule.position ?? 50) > 0)) {
      const frost = await checkFrostGuard();
      if (frost.blocked) {
        logFn(`❄️ Protection Anti-Gel active (${frost.reason}) : ouverture automatique "${rule.name}" bloquée sur les VELUX !`);
        return;
      }
      if (frost.curTemp != null) {
        logFn(`Météo vérifiée (${frost.curTemp.toFixed(1)}°C, pas de gel) -> ouverture VELUX autorisée.`);
      }
    }

    // Sécurité : un horaire automatique n'ouvre JAMAIS les fenêtres de toit (pluie/froid)
    // En revanche, une fermeture automatique referme les volets VELUX ET les fenêtres restées ouvertes
    let targets = [];
    if (action === 'close') {
      targets = accessories;
    } else if (action === 'open' || action === 'position') {
      targets = accessories.filter((a) => !isWindow(a));
    } else {
      return;
    }

    if (targets.length === 0) return;

    // Filtrage fin + actions individuelles (rule.targets + rule.itemActions)
    const idToAid = {
      shutter_1: 7,
      velux_1: 3,
      velux_2: 9,
      velux_3: 8,
      velux_4: 4,
      velux_5: 6,
    };
    const aidToId = Object.fromEntries(Object.entries(idToAid).map(([k, v]) => [v, k]));
    const itemActions = rule.itemActions && typeof rule.itemActions === 'object' ? rule.itemActions : {};

    if (Array.isArray(rule.targets) && rule.targets.length > 0) {
      const targetSet = new Set(rule.targets);
      const allowedAids = new Set();
      for (const [devId, aid] of Object.entries(idToAid)) {
        if (targetSet.has(devId)) allowedAids.add(aid);
      }
      if (allowedAids.size === 0) {
        logFn(`Règle "${rule.name}" : aucun VELUX coché dans cette règle.`);
        return;
      }
      targets = targets.filter((a) => allowedAids.has(Number(a.aid)));
      if (targets.length === 0) return;
    }

    const frost = await checkFrostGuard();
    const items = [];
    for (const a of targets) {
      const devId = aidToId[Number(a.aid)];
      const override = devId ? itemActions[devId] : '';
      const effAct = override === 'half' ? 'position' : (override || action);
      const effPos = override === 'half' ? 50 : (effAct === 'position' ? Number(rule.position ?? 50) : undefined);
      if ((effAct === 'open' || (effAct === 'position' && Number(effPos) > 0)) && frost.blocked) {
        logFn(`❄️ Anti-Gel (${frost.reason}) : ouverture bloquée sur VELUX aid=${a.aid}`);
        continue;
      }
      items.push({ aid: a.aid, targetPosIid: a.targetPosIid, action: effAct, position: effPos });
    }
    if (items.length === 0) return;

    logFn(`Exécution automatique "${rule.name}" -> ${action} sur ${items.length} équipement(s) VELUX`);
    await controlVeluxBatch(items);
  }

  async function tick() {
    const now = new Date();
    const nowMs = now.getTime();
    if (!cachedSchedules || (nowMs - lastSyncMs) >= 60_000) {
      await syncFromEsp32();
    }
    if (!cachedSchedules || cachedSchedules.vacationMode) return;

    const rules = Array.isArray(cachedSchedules.schedules) ? cachedSchedules.schedules : [];
    if (rules.length === 0) return;

    const minuteKey = now.getFullYear() * 1_000_000 + (now.getMonth() + 1) * 10_000 + now.getDate() * 100 + now.getHours() * 60 + now.getMinutes();
    if (minuteKey === lastCheckedMinuteKey) return;
    lastCheckedMinuteKey = minuteKey;

    const sunriseMin = parseHHMM(cachedSolar.sunrise);
    const sunsetMin = parseHHMM(cachedSolar.sunset);
    const todayDay = now.getDay(); // 0=Dim .. 6=Sam
    const nowMin = now.getHours() * 60 + now.getMinutes();

    for (const rule of rules) {
      if (!rule || !rule.enabled) continue;
      const days = Array.isArray(rule.days) ? rule.days : [];
      if (!days.includes(todayDay)) continue;

      const ruleMin = computeRuleMinuteForDay(
        rule,
        sunriseMin >= 0 ? sunriseMin : 480,
        sunsetMin >= 0 ? sunsetMin : 1020
      );
      if (ruleMin === nowMin) {
        logFn(`Horaire déclenché : "${rule.name}" (${rule.action} à ${formatHHMM(ruleMin)})`);
        try {
          await executeVeluxRule(rule);
        } catch (err) {
          logFn(`Erreur exécution "${rule.name}" : ${err?.message || err}`);
        }
        // Renfort anti-perte radio sur le Salon Zigbee 4s après le déclenchement ESP32
        const action = String(rule.action || '').toLowerCase();
        if (action === 'open' || action === 'close' || action === 'position') {
          setTimeout(() => {
            fetch(`${esp32Base}/api/control`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action,
                position: action === 'position' ? Number(rule.position ?? 50) : undefined,
                shutter: 0,
              }),
            }).catch(() => {});
          }, 4000);
        }
        break;
      }
    }
  }

  syncFromEsp32().then(async () => {
    const frost = await checkFrostGuard();
    const frostTxt = frost.curTemp != null
      ? ` · météo ${frost.curTemp.toFixed(1)}°C (${frost.blocked ? '❄️ ANTI-GEL ACTIF' : 'OK'})`
      : '';
    logFn(`Synchronisé avec ESP32 (${esp32Base}) — lever ${cachedSolar.sunrise}, coucher ${cachedSolar.sunset}${frostTxt}`);
  });
  const intervalId = setInterval(() => { tick().catch(() => {}); }, 10_000);
  return { stop: () => clearInterval(intervalId) };
}
