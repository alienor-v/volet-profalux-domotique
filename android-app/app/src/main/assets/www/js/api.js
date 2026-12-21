/**
 * Client réseau REST & Simulateur temps réel Profalux CalypsHOME Z300/ZBL300
 * Respecte strictement le contrat API_SPEC.md.
 *
 * - Mode Simulation actif par défaut pour tester immédiatement sans ESP32-C6.
 * - Détection automatique même origine (ESP32) vs Proxy local (/proxy?target=...) vs accès direct.
 */

import { computeSunTimes } from './solar.js';
import { DEFAULT_SCHEDULES, getNextScheduledEvent } from './scheduler.js';

const STORAGE_KEYS = {
  connection: 'volet_profalux_connection_v1',
  schedules: 'volet_profalux_schedules_v1',
  config: 'volet_profalux_config_v1',
  simState: 'volet_profalux_sim_state_v1',
};

export const DEFAULT_CONNECTION = {
  host: 'http://192.168.1.50',
  simulationMode: true,
};

export const DEFAULT_CONFIG = {
  city: 'Lausanne',
  latitude: 46.5197,
  longitude: 6.5660,
  timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  zigbeeMode: 'window_covering',
  invertDirection: false,
  travelTimeSec: 25,
  hostname: 'volet',
};

const REQUEST_TIMEOUT_MS = 6000;
const MAX_LOGS = 50;

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function formatTimeHMS(date = new Date()) {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function formatDateISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeHost(rawHost) {
  const cleaned = String(rawHost || DEFAULT_CONNECTION.host).trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_CONNECTION.host;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `http://${cleaned}`;
}

/**
 * Wrapper localStorage sûr (fonctionne aussi dans Node.js lors des tests).
 */
class SafeStorage {
  constructor() {
    this._memory = new Map();
  }

  getItem(key) {
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        return globalThis.localStorage.getItem(key);
      }
    } catch {
      // Fallback mémoire
    }
    return this._memory.has(key) ? this._memory.get(key) : null;
  }

  setItem(key, value) {
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(key, value);
        return;
      }
    } catch {
      // Fallback mémoire
    }
    this._memory.set(key, String(value));
  }
}

export class VoletApi {
  constructor() {
    this._storage = new SafeStorage();
    this._listeners = new Set();
    this._proxyAvailable = null; // null = auto-détection, true/false = confirmé

    this._connection = this._loadJson(STORAGE_KEYS.connection, DEFAULT_CONNECTION);
    this._connection = {
      host: normalizeHost(this._connection.host),
      simulationMode:
        typeof this._connection.simulationMode === 'boolean'
          ? this._connection.simulationMode
          : true,
    };

    this._config = {
      ...DEFAULT_CONFIG,
      ...this._loadJson(STORAGE_KEYS.config, DEFAULT_CONFIG),
    };

    const savedSched = this._loadJson(STORAGE_KEYS.schedules, null);
    this._schedulesData =
      savedSched && Array.isArray(savedSched.schedules)
        ? {
            vacationMode: Boolean(savedSched.vacationMode),
            schedules: clone(savedSched.schedules),
          }
        : {
            vacationMode: false,
            schedules: clone(DEFAULT_SCHEDULES),
          };

    const savedSim = this._loadJson(STORAGE_KEYS.simState, null);
    this._sim = {
      startedAtMs: Date.now() - 3600 * 1000,
      position: typeof savedSim?.position === 'number' ? savedSim.position : 100,
      targetPosition: typeof savedSim?.position === 'number' ? savedSim.position : 100,
      state:
        typeof savedSim?.position === 'number'
          ? savedSim.position === 100
            ? 'open'
            : savedSim.position === 0
              ? 'closed'
              : 'partial'
          : 'open',
      moving: false,
      zigbeePaired:
        typeof savedSim?.zigbeePaired === 'boolean' ? savedSim.zigbeePaired : true,
      pairedDeviceName: savedSim?.pairedDeviceName || 'Profalux ZBL300 (0x4A12)',
      zigbeePermitJoin: false,
      zigbeePermitJoinRemainingSec: 0,
      moveTimer: null,
      pairTimer: null,
      pairElapsedSec: 0,
      logs: [],
    };

    this._initSimulationLogs();
  }

  _loadJson(key, fallback) {
    try {
      const raw = this._storage.getItem(key);
      if (!raw) return clone(fallback);
      return JSON.parse(raw);
    } catch {
      return clone(fallback);
    }
  }

  _saveJson(key, data) {
    try {
      this._storage.setItem(key, JSON.stringify(data));
    } catch {
      // Ignore erreurs quota
    }
  }

  _persistSimState() {
    this._saveJson(STORAGE_KEYS.simState, {
      position: this._sim.position,
      zigbeePaired: this._sim.zigbeePaired,
      pairedDeviceName: this._sim.pairedDeviceName,
    });
  }

  _initSimulationLogs() {
    const now = Date.now();
    const entries = [
      { offsetSec: -18, level: 'info', msg: 'ESP32-C6-DevKitC-1 démarré (Firmware v1.0.0 — Mode Simulation)' },
      { offsetSec: -15, level: 'info', msg: 'Wi-Fi connecté — mDNS actif sur http://volet.local (192.168.1.42)' },
      { offsetSec: -12, level: 'info', msg: 'Heure NTP synchronisée (Europe/Zurich — CET/CEST)' },
      { offsetSec: -9, level: 'info', msg: 'Zigbee 3.0 Coordinator prêt (canal 15, PAN 0x1A62)' },
      {
        offsetSec: -6,
        level: 'info',
        msg: this._sim.zigbeePaired
          ? `Moteur ${this._sim.pairedDeviceName} connecté (Cluster 0x0102 Window Covering)`
          : 'Aucun moteur Zigbee appairé — lancez un appairage dans Réglages',
      },
    ];
    this._sim.logs = entries.map((e) => ({
      ts: formatTimeHMS(new Date(now + e.offsetSec * 1000)),
      level: e.level,
      msg: e.msg,
    }));
  }

  _addSimLog(msg, level = 'info') {
    this._sim.logs.push({
      ts: formatTimeHMS(new Date()),
      level,
      msg,
    });
    if (this._sim.logs.length > MAX_LOGS) {
      this._sim.logs = this._sim.logs.slice(-MAX_LOGS);
    }
  }

  /**
   * Inscrit un écouteur appelé à chaque changement d'état du volet (position, appairage, config, mode).
   * Retourne une fonction de désinscription.
   * @param {(status: object) => void} cb
   * @returns {() => void}
   */
  onStateChange(cb) {
    if (typeof cb !== 'function') return () => {};
    this._listeners.add(cb);
    return () => {
      this._listeners.delete(cb);
    };
  }

  _emitStateChange(statusOverride = null) {
    if (this._listeners.size === 0) return;
    const payload = statusOverride || this._buildSimulatedStatus();
    for (const cb of this._listeners) {
      try {
        cb(payload);
      } catch (err) {
        console.error('[VoletApi] Erreur dans onStateChange listener:', err);
      }
    }
  }

  /**
   * Retourne la configuration de connexion active.
   */
  getConnection() {
    return { ...this._connection };
  }

  /**
   * Met à jour l'adresse de l'ESP32-C6 et/ou active/désactive le Mode Simulation.
   * @param {{ host?: string, simulationMode?: boolean }} opts
   */
  setConnection({ host, simulationMode } = {}) {
    if (typeof host === 'string' && host.trim()) {
      this._connection.host = normalizeHost(host);
    }
    if (typeof simulationMode === 'boolean') {
      this._connection.simulationMode = simulationMode;
    }
    this._saveJson(STORAGE_KEYS.connection, this._connection);

    if (this._connection.simulationMode) {
      this._addSimLog('Mode Simulation activé (test local sans matériel)', 'info');
      this._emitStateChange();
    } else {
      // Réinitialise la détection proxy si l'hôte change
      this._proxyAvailable = null;
      this.getStatus()
        .then((st) => this._emitStateChange(st))
        .catch(() => {});
    }

    return this.getConnection();
  }

  /**
   * Détermine si l'application tourne sur la même origine que l'ESP32-C6.
   */
  _isSameOriginAsEsp() {
    if (typeof window === 'undefined' || !window.location) return false;
    return window.location.origin === this._connection.host;
  }

  /**
   * Détermine si l'application est servie par le serveur local PC/Mobile doté de /proxy?target=.
   */
  _canUseLocalProxy() {
    if (this._proxyAvailable === false) return false;
    if (typeof window === 'undefined' || !window.location) return false;
    const { protocol, hostname, port } = window.location;
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    if (this._isSameOriginAsEsp()) return false;

    const isLocalHost =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname);

    return isLocalHost && (port === '8080' || port === '8765' || port === '3000' || this._proxyAvailable === true);
  }

  async _fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      return response;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Délai dépassé : impossible de joindre ${this._connection.host}`);
      }
      throw new Error(`Connexion impossible vers ${this._connection.host} (${err?.message || 'erreur réseau'})`);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Effectue une requête HTTP REST vers l'ESP32-C6 (même origine, proxy local, ou CORS direct).
   */
  async _request(path, method = 'GET', body = null) {
    const fetchOptions = {
      method,
      headers: {
        Accept: 'application/json',
      },
    };

    if (body !== null) {
      fetchOptions.headers['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(body);
    }

    const directUrl = this._isSameOriginAsEsp()
      ? path
      : `${this._connection.host}${path}`;

    let response;

    if (this._canUseLocalProxy()) {
      const targetUrl = `${this._connection.host}${path}`;
      const proxyUrl = `/proxy?target=${encodeURIComponent(targetUrl)}`;
      try {
        response = await this._fetchWithTimeout(proxyUrl, fetchOptions);
        if (response.status === 404 || response.status === 405) {
          // Serveur statique sans route /proxy : bascule sur accès direct CORS
          this._proxyAvailable = false;
          response = await this._fetchWithTimeout(directUrl, fetchOptions);
        } else {
          this._proxyAvailable = true;
        }
      } catch (proxyErr) {
        // Si le proxy local lui-même échoue, tente en direct avant de remonter l'erreur
        try {
          response = await this._fetchWithTimeout(directUrl, fetchOptions);
        } catch {
          throw proxyErr;
        }
      }
    } else {
      response = await this._fetchWithTimeout(directUrl, fetchOptions);
    }

    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }

    if (!response.ok) {
      const msg = json?.error || `Erreur HTTP ${response.status} sur ${path}`;
      throw new Error(msg);
    }

    return json;
  }

  /**
   * Construit l'objet GET /api/status complet en Mode Simulation.
   */
  _buildSimulatedStatus() {
    const now = new Date();
    const lat = Number(this._config.latitude) || DEFAULT_CONFIG.latitude;
    const lon = Number(this._config.longitude) || DEFAULT_CONFIG.longitude;
    const sun = computeSunTimes(now, lat, lon);

    const nextEvt = getNextScheduledEvent(
      this._schedulesData.schedules,
      this._schedulesData.vacationMode,
      now,
      lat,
      lon
    );

    const nextSchedule = nextEvt
      ? {
          id: nextEvt.rule.id,
          name: nextEvt.rule.name,
          time: nextEvt.timeStr,
          action: nextEvt.rule.action,
          dayLabel: nextEvt.dayLabel,
        }
      : null;

    return {
      device: 'Volet Profalux ESP32-C6',
      board: 'ESP32-C6-DevKitC-1',
      firmwareVersion: '1.0.0',
      simulationMode: true,
      wifiConnected: true,
      ip: '192.168.1.42',
      rssi: -56,
      zigbeePaired: this._sim.zigbeePaired,
      pairedDeviceName: this._sim.zigbeePaired ? this._sim.pairedDeviceName : null,
      zigbeePermitJoin: this._sim.zigbeePermitJoin,
      zigbeePermitJoinRemainingSec: this._sim.zigbeePermitJoinRemainingSec,
      zigbeeMode: this._config.zigbeeMode || 'window_covering',
      position: Math.round(this._sim.position),
      targetPosition: Math.round(this._sim.targetPosition),
      state: this._sim.state,
      moving: this._sim.moving,
      time: formatTimeHMS(now),
      date: formatDateISO(now),
      dayOfWeek: now.getDay(),
      ntpSynced: true,
      solar: {
        latitude: lat,
        longitude: lon,
        city: this._config.city || DEFAULT_CONFIG.city,
        sunrise: sun.sunrise,
        sunset: sun.sunset,
      },
      vacationMode: this._schedulesData.vacationMode,
      nextSchedule,
      uptimeSec: Math.floor((Date.now() - this._sim.startedAtMs) / 1000),
    };
  }

  _stopSimMotor(reasonState = null) {
    if (this._sim.moveTimer) {
      clearInterval(this._sim.moveTimer);
      this._sim.moveTimer = null;
    }
    this._sim.moving = false;
    this._sim.position = Math.max(0, Math.min(100, Math.round(this._sim.position)));
    this._sim.targetPosition = this._sim.position;

    if (reasonState) {
      this._sim.state = reasonState;
    } else if (this._sim.position >= 100) {
      this._sim.state = 'open';
    } else if (this._sim.position <= 0) {
      this._sim.state = 'closed';
    } else {
      this._sim.state = 'partial';
    }

    this._persistSimState();
  }

  _startSimMovement(target) {
    const clampedTarget = Math.max(0, Math.min(100, Math.round(target)));
    if (this._sim.moveTimer) {
      clearInterval(this._sim.moveTimer);
      this._sim.moveTimer = null;
    }

    this._sim.targetPosition = clampedTarget;

    if (Math.round(this._sim.position) === clampedTarget) {
      this._stopSimMotor();
      this._emitStateChange();
      return;
    }

    const travelSec = Math.max(5, Math.min(120, Number(this._config.travelTimeSec) || 25));
    const tickMs = 250;
    const stepPerTick = (100 / travelSec) * (tickMs / 1000);
    const goingUp = clampedTarget > this._sim.position;

    this._sim.moving = true;
    this._sim.state = goingUp ? 'opening' : 'closing';
    this._addSimLog(
      goingUp
        ? `Commande moteur : ouverture vers ${clampedTarget}%`
        : `Commande moteur : fermeture vers ${clampedTarget}%`,
      'info'
    );
    this._emitStateChange();

    this._sim.moveTimer = setInterval(() => {
      if (goingUp) {
        this._sim.position = Math.min(clampedTarget, this._sim.position + stepPerTick);
      } else {
        this._sim.position = Math.max(clampedTarget, this._sim.position - stepPerTick);
      }

      if (Math.abs(this._sim.position - clampedTarget) < 0.05) {
        this._sim.position = clampedTarget;
        this._stopSimMotor();
        this._addSimLog(`Volet arrivé à ${this._sim.position}% (${this._sim.state})`, 'info');
      }

      this._emitStateChange();
    }, tickMs);
  }

  /**
   * GET /api/status
   */
  async getStatus() {
    if (this._connection.simulationMode) {
      return this._buildSimulatedStatus();
    }
    const status = await this._request('/api/status', 'GET');
    return { ...status, simulationMode: false };
  }

  /**
   * POST /api/control
   * @param {'open'|'close'|'stop'|'position'} action
   * @param {number} [value] Position 0..100 si action === 'position'
   */
  async control(action, value) {
    const payload = action === 'position' ? { action, value: Math.round(Number(value) || 0) } : { action };

    if (this._connection.simulationMode) {
      if (!this._sim.zigbeePaired) {
        this._addSimLog('Commande ignorée : aucun moteur Zigbee appairé', 'warn');
      }

      if (action === 'stop') {
        const wasMoving = this._sim.moving;
        this._stopSimMotor(
          this._sim.position >= 100
            ? 'open'
            : this._sim.position <= 0
              ? 'closed'
              : 'stopped'
        );
        this._addSimLog(
          wasMoving
            ? `Arrêt immédiat du volet à ${this._sim.position}%`
            : `Commande STOP envoyée (position ${this._sim.position}%)`,
          'info'
        );
        this._emitStateChange();
      } else if (action === 'open') {
        this._startSimMovement(100);
      } else if (action === 'close') {
        this._startSimMovement(0);
      } else if (action === 'position') {
        this._startSimMovement(payload.value);
      } else {
        throw new Error(`Action inconnue : ${action}`);
      }

      return {
        ok: true,
        position: Math.round(this._sim.position),
        targetPosition: Math.round(this._sim.targetPosition),
        state: this._sim.state,
        moving: this._sim.moving,
      };
    }

    const res = await this._request('/api/control', 'POST', payload);
    this.getStatus()
      .then((st) => this._emitStateChange(st))
      .catch(() => {});
    return res;
  }

  /**
   * GET /api/schedules
   */
  async getSchedules() {
    if (this._connection.simulationMode) {
      return clone(this._schedulesData);
    }
    return this._request('/api/schedules', 'GET');
  }

  /**
   * POST /api/schedules
   * @param {{ vacationMode: boolean, schedules: Array<object> }} payload
   */
  async saveSchedules({ vacationMode = false, schedules = [] } = {}) {
    const cleanPayload = {
      vacationMode: Boolean(vacationMode),
      schedules: Array.isArray(schedules) ? clone(schedules) : [],
    };

    if (this._connection.simulationMode) {
      this._schedulesData = cleanPayload;
      this._saveJson(STORAGE_KEYS.schedules, this._schedulesData);
      const activeCount = cleanPayload.schedules.filter((s) => s.enabled).length;
      this._addSimLog(
        cleanPayload.vacationMode
          ? `Horaires enregistrés (${activeCount} actifs) — Mode Vacances ACTIVÉ`
          : `Horaires enregistrés (${activeCount} règles actives)`,
        'info'
      );
      this._emitStateChange();
      return { ok: true, ...clone(this._schedulesData) };
    }

    const res = await this._request('/api/schedules', 'POST', cleanPayload);
    this.getStatus()
      .then((st) => this._emitStateChange(st))
      .catch(() => {});
    return res;
  }

  /**
   * GET /api/config
   */
  async getDeviceConfig() {
    if (this._connection.simulationMode) {
      return { ...this._config };
    }
    return this._request('/api/config', 'GET');
  }

  /**
   * POST /api/config
   * @param {object} cfg
   */
  async saveDeviceConfig(cfg = {}) {
    const merged = {
      ...this._config,
      ...cfg,
      latitude: Number(cfg.latitude ?? this._config.latitude),
      longitude: Number(cfg.longitude ?? this._config.longitude),
      travelTimeSec: Math.max(5, Math.min(120, Number(cfg.travelTimeSec ?? this._config.travelTimeSec) || 25)),
      invertDirection: Boolean(cfg.invertDirection ?? this._config.invertDirection),
    };

    if (this._connection.simulationMode) {
      this._config = merged;
      this._saveJson(STORAGE_KEYS.config, this._config);
      this._addSimLog(
        `Configuration sauvegardée (${merged.city}, ${merged.latitude.toFixed(4)}°N, mode ${merged.zigbeeMode})`,
        'info'
      );
      this._emitStateChange();
      return { ok: true, ...merged };
    }

    const res = await this._request('/api/config', 'POST', merged);
    this._config = merged;
    this.getStatus()
      .then((st) => this._emitStateChange(st))
      .catch(() => {});
    return res;
  }

  /**
   * POST /api/zigbee/pair
   * @param {number} [durationSec=120]
   */
  async startPairing(durationSec = 120) {
    const duration = Math.max(15, Math.min(254, Math.round(Number(durationSec) || 120)));

    if (this._connection.simulationMode) {
      if (this._sim.pairTimer) {
        clearInterval(this._sim.pairTimer);
        this._sim.pairTimer = null;
      }

      this._sim.zigbeePermitJoin = true;
      this._sim.zigbeePermitJoinRemainingSec = duration;
      this._sim.pairElapsedSec = 0;

      this._addSimLog(
        `Réseau Zigbee ouvert pour appairage (${duration} s) — faites 4 appuis courts + 1 appui long (15 s) sur R`,
        'info'
      );
      this._emitStateChange();

      this._sim.pairTimer = setInterval(() => {
        this._sim.pairElapsedSec += 1;
        this._sim.zigbeePermitJoinRemainingSec = Math.max(
          0,
          this._sim.zigbeePermitJoinRemainingSec - 1
        );

        // Détection simulée réaliste au bout de 5 secondes
        if (this._sim.pairElapsedSec === 5) {
          clearInterval(this._sim.pairTimer);
          this._sim.pairTimer = null;
          this._sim.zigbeePermitJoin = false;
          this._sim.zigbeePermitJoinRemainingSec = 0;
          this._sim.zigbeePaired = true;
          this._sim.pairedDeviceName = 'Profalux ZBL300 (0x4A12)';
          this._persistSimState();
          this._addSimLog(
            'Moteur détecté et appairé : Profalux ZBL300 (0x4A12) — Cluster 0x0102 prêt !',
            'info'
          );
          this._emitStateChange();
          return;
        }

        if (this._sim.zigbeePermitJoinRemainingSec <= 0) {
          clearInterval(this._sim.pairTimer);
          this._sim.pairTimer = null;
          this._sim.zigbeePermitJoin = false;
          this._addSimLog("Fenêtre d'appairage Zigbee expirée", 'warn');
        }

        this._emitStateChange();
      }, 1000);

      return { ok: true, permitJoin: true, durationSec: duration };
    }

    const res = await this._request('/api/zigbee/pair', 'POST', { durationSec: duration });
    this.getStatus()
      .then((st) => this._emitStateChange(st))
      .catch(() => {});
    return res;
  }

  /**
   * POST /api/zigbee/reset
   */
  async resetZigbee() {
    if (this._connection.simulationMode) {
      if (this._sim.pairTimer) {
        clearInterval(this._sim.pairTimer);
        this._sim.pairTimer = null;
      }
      this._stopSimMotor();
      this._sim.zigbeePaired = false;
      this._sim.zigbeePermitJoin = false;
      this._sim.zigbeePermitJoinRemainingSec = 0;
      this._persistSimState();
      this._addSimLog('Réseau Zigbee réinitialisé (configuration Wi-Fi conservée)', 'warn');
      this._emitStateChange();
      return { ok: true };
    }

    const res = await this._request('/api/zigbee/reset', 'POST', {});
    this.getStatus()
      .then((st) => this._emitStateChange(st))
      .catch(() => {});
    return res;
  }

  /**
   * GET /api/logs
   */
  async getLogs() {
    if (this._connection.simulationMode) {
      return { logs: clone(this._sim.logs) };
    }
    return this._request('/api/logs', 'GET');
  }

  /**
   * Nettoie les intervalles actifs (utile pour les tests automatisés).
   */
  destroy() {
    if (this._sim.moveTimer) {
      clearInterval(this._sim.moveTimer);
      this._sim.moveTimer = null;
    }
    if (this._sim.pairTimer) {
      clearInterval(this._sim.pairTimer);
      this._sim.pairTimer = null;
    }
    this._listeners.clear();
  }
}
