// ============================================================================
// Moteur Maison Multi-Pièces : 6 VELUX (dont 2 ouvrants) + 3 Volets Roulants
// Compatible Profalux ESP32-C6 & Passerelle VELUX ACTIVE (Netatmo / Local)
// ============================================================================

const HOME_STORAGE_KEY = 'volet_profalux_home_v2';
const HOME_LEGACY_KEY = 'volet_profalux_home_v1';
const HOME_MIGRATED_KEY = 'volet_profalux_home_v1_migrated';
const HOME_META_KEY = 'volet_profalux_home_meta_v2';
const VELUX_CFG_KEY = 'volet_profalux_velux_cfg_v1';
const OPENPROFALUX_CFG_KEY = 'volet_profalux_openprofalux_cfg_v1';
const CLIMATE_STORAGE_KEY = 'volet_profalux_climate_v1';
const HEATER_SCHEDULES_KEY = 'volet_profalux_heater_schedules_v1';
const VACATION_CFG_KEY = 'volet_profalux_vacation_cfg_v1';
const CLOUD_RELAY_URL = 'https://ntfy.sh/YOUR_CLOUD_RELAY_TOPIC';
const CLOUD_STATE_URL = 'https://ntfy.sh/YOUR_CLOUD_STATE_TOPIC/json?poll=1&since=12h';
const CLOUD_RELAY_SECRET = 'YOUR_CLOUD_RELAY_SECRET';

export const PILOT_WIRE_MODES = [
  { id: 'comfort',   label: 'Confort' },
  { id: 'comfort_1', label: 'C -1°' },
  { id: 'comfort_2', label: 'C -2°' },
  { id: 'eco',       label: 'Éco' },
  { id: 'frost',     label: 'Hors-gel' },
  { id: 'off',       label: 'Arrêt' },
];

export const DEFAULT_CLIMATE_DEVICES = {
  heaters: [
    { id: 'heat_sauter',   name: 'Radiateur Sauter',   room: 'Pièce principale', addr: '', endpoint: 1, mode: 'eco' },
    { id: 'heat_bestherm', name: 'Radiateur Bestherm', room: 'Étage / Bureau',   addr: '', endpoint: 1, mode: 'eco' },
    { id: 'heat_delonghi', name: 'Radiateur DeLonghi', room: 'Chambre',          addr: '', endpoint: 1, mode: 'eco' },
    { id: 'heat_towel',    name: 'Sèche-serviette',    room: 'Salle de bain',    addr: '', endpoint: 1, mode: 'off' },
  ],
  waterHeaters: [
    { id: 'wh_haut', name: 'Chauffe-eau Haut', room: 'Étage', protocol: 'shelly', host: 'http://192.168.1.51', on: true },
    { id: 'wh_bas',  name: 'Chauffe-eau Bas',  room: 'RDC',   protocol: 'zigbee', addr: '', endpoint: 1, on: true },
  ],
};

export const DEFAULT_HOME_DEVICES = [
  {
    id: 'shutter_1',
    name: 'Volet Chambre principale',
    room: 'Chambre 1',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: true,
    travelTimeSec: 22,
    windowTravelTimeSec: 18,
    position: 0,
    targetPosition: 0,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    host: '',
    veluxModuleId: 'velux_aid_7',
    hapShutter: { aid: 7, targetPosIid: 11, holdIid: null, name: 'VELUX #7 (SERIAL_SHUTTER_1)' },
    hapWindow: { aid: 5, targetPosIid: 11, holdIid: null, name: 'Fenêtre #5 (SERIAL_WINDOW_2)' },
    scheduleMode: 'shared',
  },
  {
    id: 'shutter_2',
    name: 'Volet Cuisine',
    room: 'Pièce principale',
    protocol: 'openprofalux',
    brand: 'OpenProfalux 868',
    openProfaluxId: 'Cuisine',
    hasWindow: false,
    travelTimeSec: 26,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    host: '',
    scheduleMode: 'shared',
  },
  {
    id: 'shutter_3',
    name: 'Volet Salon',
    room: 'Pièce principale',
    protocol: 'esp32',
    brand: 'Profalux Zigbee Z300',
    hasWindow: false,
    travelTimeSec: 28,
    position: 85,
    targetPosition: 85,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    host: 'http://192.168.1.50',
    scheduleMode: 'shared',
  },
  {
    id: 'velux_1',
    name: 'VELUX Mezzanine',
    room: 'Mezzanine',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: false,
    position: 0,
    targetPosition: 0,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    veluxModuleId: 'velux_aid_3',
    hapShutter: { aid: 3, targetPosIid: 11, holdIid: null, name: 'VELUX #3 (SERIAL_SHUTTER_2)' },
    hapWindow: null,
    scheduleMode: 'shared',
  },
  {
    id: 'velux_2',
    name: 'VELUX SDB haut',
    room: 'SDB',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: false,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    veluxModuleId: 'velux_aid_9',
    hapShutter: { aid: 9, targetPosIid: 11, holdIid: null, name: 'VELUX #9 (SERIAL_SHUTTER_3)' },
    hapWindow: null,
    scheduleMode: 'shared',
  },
  {
    id: 'velux_3',
    name: 'VELUX SDB bas',
    room: 'SDB',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: false,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    veluxModuleId: 'velux_aid_8',
    hapShutter: { aid: 8, targetPosIid: 11, holdIid: null, name: 'VELUX #8 (SERIAL_SHUTTER_4)' },
    hapWindow: null,
    scheduleMode: 'shared',
  },
  {
    id: 'velux_4',
    name: 'VELUX Chambre 3',
    room: 'Chambre 3',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: false,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    veluxModuleId: 'velux_aid_4',
    hapShutter: { aid: 4, targetPosIid: 11, holdIid: null, name: 'VELUX #4 (SERIAL_SHUTTER_5)' },
    hapWindow: null,
    scheduleMode: 'shared',
  },
  {
    id: 'velux_5',
    name: 'VELUX Chambre 2',
    room: 'Chambre 2',
    protocol: 'velux_active',
    brand: 'VELUX ACTIVE',
    hasWindow: true,
    travelTimeSec: 22,
    windowTravelTimeSec: 18,
    position: 0,
    targetPosition: 0,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    veluxModuleId: 'velux_aid_6',
    hapShutter: { aid: 6, targetPosIid: 11, holdIid: null, name: 'VELUX #6 (SERIAL_SHUTTER_6)' },
    hapWindow: { aid: 2, targetPosIid: 11, holdIid: null, name: 'Fenêtre #2 (SERIAL_WINDOW_1)' },
    scheduleMode: 'shared',
  },
  {
    id: 'velux_6',
    name: 'Ancien bureau',
    room: 'Ancien bureau',
    protocol: 'openprofalux',
    brand: 'OpenProfalux 868',
    openProfaluxId: 'AncienBureau',
    hasWindow: false,
    travelTimeSec: 24,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    host: '',
    scheduleMode: 'shared',
  },
  {
    id: 'dev_mxuk1oji_i86',
    name: 'Pièce du fond',
    room: 'Pièce du fond',
    protocol: 'openprofalux',
    brand: 'OpenProfalux 868',
    openProfaluxId: 'PieceDuFond',
    hasWindow: false,
    travelTimeSec: 24,
    position: 100,
    targetPosition: 100,
    windowPosition: 0,
    targetWindowPosition: 0,
    moving: false,
    host: '',
    scheduleMode: 'shared',
  },
];

export const DEFAULT_VELUX_CONFIG = {
  enabled: true,
  simulationMode: false,
  bridgeType: 'homekit_local',
  pcBridgeUrl: 'http://192.168.1.100:8765',
  homeId: '',
  accessToken: '',
  localBridgeUrl: 'http://homeassistant.local:8123',
  connected: true,
  gatewayName: 'Passerelle VELUX (192.168.1.20)',
};

export const DEFAULT_OPENPROFALUX_CONFIG = {
  simulationMode: false,
  host: 'http://192.168.1.50',
};

export const SCHEDULE_TARGETS = [
  { id: 'all', label: 'Toute la maison (10 équipements)' },
  { id: 'shutters', label: 'Tous les volets roulants (4)' },
  { id: 'velux', label: 'Tous les VELUX (6)' },
  { id: 'velux_windows', label: 'Fenêtres VELUX ouvrantes (2)' },
];

export class HomeManager {
  constructor(primaryApi) {
    this.primaryApi = primaryApi;
    this.recoveredFromV1 = false;
    this.devices = this._loadDevices();
    this.veluxConfig = this._loadVeluxConfig();
    this.openProfaluxConfig = this._loadOpenProfaluxConfig();
    this.meta = this._loadMeta();
    this.selectedDeviceId = this.devices[0]?.id || 'shutter_1';
    this.listeners = new Set();
    this._animTimer = null;
  }

  _loadOpenProfaluxConfig() {
    try {
      const raw = localStorage.getItem(OPENPROFALUX_CFG_KEY);
      if (raw) return { ...DEFAULT_OPENPROFALUX_CONFIG, ...JSON.parse(raw) };
    } catch { /* ignore */ }
    return { ...DEFAULT_OPENPROFALUX_CONFIG };
  }

  getOpenProfaluxConfig() {
    return { ...this.openProfaluxConfig };
  }

  saveOpenProfaluxConfig(patch) {
    this.openProfaluxConfig = { ...this.openProfaluxConfig, ...patch };
    try {
      localStorage.setItem(OPENPROFALUX_CFG_KEY, JSON.stringify(this.openProfaluxConfig));
    } catch { /* ignore */ }
    this._emit();
    return this.openProfaluxConfig;
  }

  async testOpenProfaluxConnection() {
    const base = (this.openProfaluxConfig.host || 'http://openprofalux.local').replace(/\/+$/, '');
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const statusUrl = isLocalServer
      ? `/proxy?target=${encodeURIComponent(`${base}/api/status`)}`
      : `${base}/api/status`;
    const data = await this._fetchJsonQuiet(statusUrl);
    if (data) return { ok: true, data };

    // Fallback : certaines versions d'OpenProfalux servent uniquement l'interface HTML sur "/"
    const rootUrl = isLocalServer
      ? `/proxy?target=${encodeURIComponent(`${base}/`)}`
      : `${base}/`;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(rootUrl, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (res.ok) return { ok: true, data: { status: 'online' } };
    } catch { /* ignore */ }
    return { ok: false, error: `Boîtier OpenProfalux injoignable sur ${base}` };
  }

  async enrolCC1101Shutter(shutterId) {
    const base = (this.openProfaluxConfig.host || 'http://192.168.1.50').replace(/\/+$/, '');
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const url = isLocalServer
      ? `/proxy?target=${encodeURIComponent(`${base}/api/cc1101/enrol`)}`
      : `${base}/api/cc1101/enrol`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: shutterId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Erreur HTTP ${res.status}`);
    }
    return data;
  }

  _loadMeta() {
    try {
      const raw = localStorage.getItem(HOME_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          updatedAt: this.recoveredFromV1 ? Date.now() : (Number(parsed.updatedAt) || 0),
          autoExportFile: parsed.autoExportFile !== false,
        };
      }
    } catch { /* ignore */ }
    const hasExisting = this.recoveredFromV1 || Boolean(localStorage.getItem(HOME_STORAGE_KEY));
    return { updatedAt: hasExisting ? Date.now() : 0, autoExportFile: true };
  }

  _saveMeta(touchTimestamp = false) {
    if (touchTimestamp) this.meta.updatedAt = Date.now();
    try {
      localStorage.setItem(HOME_META_KEY, JSON.stringify(this.meta));
    } catch { /* ignore */ }
  }

  isAutoExportEnabled() {
    return this.meta.autoExportFile !== false;
  }

  setAutoExportEnabled(enabled) {
    this.meta.autoExportFile = Boolean(enabled);
    this._saveMeta(false);
    this._emit();
  }

  exportHomePayload() {
    return {
      ok: true,
      version: 2,
      updatedAt: this.meta.updatedAt || Date.now(),
      devices: this.devices.map((d) => ({
        id: d.id,
        name: d.name,
        room: d.room,
        protocol: d.protocol,
        brand: d.brand,
        hasWindow: Boolean(d.hasWindow),
        position: Math.round(d.position ?? 100),
        windowPosition: Math.round(d.windowPosition ?? 0),
        host: d.host || '',
        openProfaluxId: d.openProfaluxId || '',
        veluxModuleId: d.veluxModuleId || '',
        hapShutter: d.hapShutter || null,
        hapWindow: d.hapWindow || null,
        scheduleMode: d.scheduleMode || 'shared',
      })),
      veluxConfig: {
        simulationMode: Boolean(this.veluxConfig.simulationMode),
        bridgeType: this.veluxConfig.bridgeType || 'homekit_local',
        pcBridgeUrl: this.veluxConfig.pcBridgeUrl || 'http://192.168.1.100:8765',
        homeId: this.veluxConfig.homeId || '',
        gatewayName: this.veluxConfig.gatewayName || 'Passerelle VELUX (192.168.1.20)',
      },
      openProfaluxConfig: {
        simulationMode: Boolean(this.openProfaluxConfig.simulationMode),
        host: this.openProfaluxConfig.host || 'http://openprofalux.local',
      },
      climate: this.getClimateState(),
      heaterSchedules: this.getHeaterSchedules(),
    };
  }

  importHomePayload(payload, { fromRemote = false } = {}) {
    if (!payload || !Array.isArray(payload.devices) || payload.devices.length === 0) {
      return false;
    }
    this.devices = payload.devices.map((d, idx) => ({
      id: d.id || `dev_${idx + 1}`,
      name: String(d.name || `Équipement ${idx + 1}`).trim(),
      room: String(d.room || 'Maison').trim(),
      protocol: d.protocol === 'esp32' ? 'esp32' : d.protocol === 'openprofalux' ? 'openprofalux' : 'velux_active',
      brand: String(d.brand || (d.protocol === 'esp32' ? 'Profalux Zigbee' : d.protocol === 'openprofalux' ? 'OpenProfalux 868' : 'VELUX ACTIVE')),
      openProfaluxId: String(d.openProfaluxId || ''),
      hasWindow: Boolean(d.hasWindow && d.protocol === 'velux_active'),
      position: Math.max(0, Math.min(100, Math.round(Number(d.position ?? 100)))),
      targetPosition: Math.max(0, Math.min(100, Math.round(Number(d.position ?? 100)))),
      windowPosition: Math.max(0, Math.min(100, Math.round(Number(d.windowPosition ?? 0)))),
      targetWindowPosition: Math.max(0, Math.min(100, Math.round(Number(d.windowPosition ?? 0)))),
      moving: false,
      host: String(d.host || '').trim(),
      veluxModuleId: String(d.veluxModuleId || ''),
      hapShutter: d.hapShutter || null,
      hapWindow: d.hapWindow || null,
      scheduleMode: d.scheduleMode === 'custom' ? 'custom' : 'shared',
    }));

    if (payload.veluxConfig && typeof payload.veluxConfig === 'object') {
      this.veluxConfig = { ...this.veluxConfig, ...payload.veluxConfig };
      try {
        localStorage.setItem(VELUX_CFG_KEY, JSON.stringify(this.veluxConfig));
      } catch { /* ignore */ }
    }
    if (payload.openProfaluxConfig && typeof payload.openProfaluxConfig === 'object') {
      this.openProfaluxConfig = { ...this.openProfaluxConfig, ...payload.openProfaluxConfig };
      try {
        localStorage.setItem(OPENPROFALUX_CFG_KEY, JSON.stringify(this.openProfaluxConfig));
      } catch { /* ignore */ }
    }
    if (payload.climate && Array.isArray(payload.climate.heaters) && Array.isArray(payload.climate.waterHeaters)) {
      this._climate = JSON.parse(JSON.stringify(payload.climate));
      try {
        localStorage.setItem(CLIMATE_STORAGE_KEY, JSON.stringify(this._climate));
      } catch { /* ignore */ }
    }
    if (Array.isArray(payload.heaterSchedules)) {
      this._heaterSchedules = JSON.parse(JSON.stringify(payload.heaterSchedules));
      try {
        localStorage.setItem(HEATER_SCHEDULES_KEY, JSON.stringify(this._heaterSchedules));
      } catch { /* ignore */ }
    }

    if (!this.devices.some((d) => d.id === this.selectedDeviceId)) {
      this.selectedDeviceId = this.devices[0].id;
    }

    this.meta.updatedAt = fromRemote
      ? (Number(payload.updatedAt) || Date.now())
      : Date.now();
    this._saveMeta(false);
    this._saveDevices();
    this._emit();
    return true;
  }

  downloadHomeJson() {
    try {
      const payload = this.exportHomePayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ma-maison-volet.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    }
  }

  async _fetchJsonQuiet(url, options = {}) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(url, { ...options, signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  _getEsp32HomeUrl() {
    const conn = this.primaryApi?.getConnection?.();
    if (!conn || conn.simulationMode || !conn.host) return null;
    const base = conn.host.replace(/\/+$/, '');
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    if (isLocalServer) {
      return `/proxy?target=${encodeURIComponent(`${base}/api/home`)}`;
    }
    return `${base}/api/home`;
  }

  _getPcHomeUrls() {
    const pcBridge = (this.veluxConfig?.pcBridgeUrl || 'http://192.168.1.100:8765').replace(/\/+$/, '');
    const isLocalHttp = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const port = typeof window !== 'undefined' ? String(window.location.port || '') : '';
    const urls = [];
    if (isLocalHttp) {
      if (port === '8765') {
        urls.push('/local-home');
      } else {
        // VoletProfalux.exe tourne sur un autre port local : priorité au pont partagé :8765 (utilisé par les téléphones)
        urls.push('http://127.0.0.1:8765/local-home');
        if (`${pcBridge}/local-home` !== 'http://127.0.0.1:8765/local-home') {
          urls.push(`${pcBridge}/local-home`);
        }
        urls.push('/local-home');
      }
    } else {
      urls.push(`${pcBridge}/local-home`);
    }
    return urls;
  }

  async syncToRemote({ triggerDownload = false } = {}) {
    this._saveMeta(true);
    const payload = this.exportHomePayload();
    const body = JSON.stringify(payload);
    const results = { localFile: false, esp32: false, downloaded: false };

    // 1. Sauvegarde automatique dans le fichier partagé du PC (pont :8765 + secours local VoletProfalux.exe)
    for (const pcHomeUrl of this._getPcHomeUrls()) {
      const rPc = await this._fetchJsonQuiet(pcHomeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (rPc && rPc.ok) {
        results.localFile = true;
        if (Number(rPc.updatedAt) > 0 && !results._stamped) {
          this.meta.updatedAt = Number(rPc.updatedAt);
          this._saveMeta(false);
          results._stamped = true;
        }
      }
    }

    // 2. Sauvegarde automatique en NVS dans l'ESP32-C6 (synchro PC + Android + iOS)
    const espUrl = this._getEsp32HomeUrl();
    if (espUrl) {
      const r = await this._fetchJsonQuiet(espUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (r && r.ok) results.esp32 = true;
    }

    // 3. Export automatique du fichier ma-maison-volet.json si demandé & activé
    if (triggerDownload && this.isAutoExportEnabled()) {
      results.downloaded = this.downloadHomeJson();
    }

    return results;
  }

  async syncFromRemote() {
    let bestRemote = null;

    // 1. Lire l'ESP32-C6 si connecté en mode réel
    const espUrl = this._getEsp32HomeUrl();
    if (espUrl) {
      const d = await this._fetchJsonQuiet(espUrl);
      if (d && !d.empty && Array.isArray(d.devices) && d.devices.length > 0) {
        bestRemote = d;
      }
    }

    // 2. Lire le fichier partagé sur le PC (pont :8765 en priorité, même depuis VoletProfalux.exe)
    for (const pcHomeUrl of this._getPcHomeUrls()) {
      const local = await this._fetchJsonQuiet(pcHomeUrl);
      if (local && !local.empty && Array.isArray(local.devices) && local.devices.length > 0) {
        const localTs = Number(local.updatedAt) || 0;
        const bestTs = Number(bestRemote?.updatedAt) || 0;
        if (!bestRemote || localTs > bestTs || (localTs === bestTs && local.climate && !bestRemote.climate)) {
          bestRemote = local;
        }
      }
    }

    const localTs = Number(this.meta.updatedAt) || 0;
    const remoteTs = Number(bestRemote?.updatedAt) || 0;

    // Le serveur PC (home-config.json) est la source de vérité partagée :
    // dès que son horodatage change (même si les horloges des téléphones diffèrent), on importe !
    if (bestRemote && remoteTs > 0 && remoteTs !== localTs) {
      this.importHomePayload(bestRemote, { fromRemote: true });
      await this._autoConnectPairedVelux();
      return { imported: true, source: espUrl ? 'sync' : 'local-file' };
    }

    // Seulement si le serveur est encore vide, on pousse notre config locale
    if (!bestRemote && localTs > 0) {
      await this.syncToRemote({ triggerDownload: false });
      await this._autoConnectPairedVelux();
      return { imported: false, pushed: true };
    }

    await this._autoConnectPairedVelux();
    return { imported: false, pushed: false };
  }

  async _autoConnectPairedVelux() {
    const st = await this.getVeluxBridgeStatus();
    if (st && st.ok && st.paired && st.online && Array.isArray(st.accessories) && st.accessories.length > 0) {
      this.saveVeluxConfig({ simulationMode: false, connected: true, bridgeType: 'homekit_local' });
      this.mapRealVeluxAccessories(st.accessories);
    }
  }

  _loadDevices() {
    try {
      // Récupération automatique des modifications enregistrées sous l'ancienne clé v1 !
      const legacyRaw = localStorage.getItem(HOME_LEGACY_KEY);
      const alreadyMigrated = localStorage.getItem(HOME_MIGRATED_KEY) === '1';
      if (legacyRaw && !alreadyMigrated) {
        const legacyParsed = JSON.parse(legacyRaw);
        if (Array.isArray(legacyParsed) && legacyParsed.length > 0) {
          const recovered = legacyParsed.map((d) => ({
            ...d,
            moving: false,
            targetPosition: d.position ?? 100,
            targetWindowPosition: d.windowPosition ?? 0,
            scheduleMode: d.scheduleMode || 'shared',
          }));
          // Ajouter le 4e volet seulement s'il n'y a pas encore 4 volets ESP32
          const espCount = recovered.filter((d) => d.protocol === 'esp32').length;
          if (espCount < 4 && !recovered.some((d) => d.id === 'shutter_4')) {
            recovered.push({
              id: 'shutter_4',
              name: 'Volet 4 (à renommer)',
              room: 'Autres',
              protocol: 'esp32',
              brand: 'Volet roulant',
              hasWindow: false,
              position: 100,
              targetPosition: 100,
              windowPosition: 0,
              targetWindowPosition: 0,
              moving: false,
              host: '',
              scheduleMode: 'shared',
            });
          }
          localStorage.setItem(HOME_STORAGE_KEY, JSON.stringify(recovered));
          localStorage.setItem(HOME_MIGRATED_KEY, '1');
          this.recoveredFromV1 = true;
          return recovered;
        }
      }

      const raw = localStorage.getItem(HOME_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((d) => ({
            ...d,
            moving: false,
            targetPosition: d.position ?? 100,
            targetWindowPosition: d.windowPosition ?? 0,
            scheduleMode: d.scheduleMode || 'shared',
          }));
        }
      }
    } catch {
      // Fallback defaults
    }
    return DEFAULT_HOME_DEVICES.map((d) => ({ ...d }));
  }

  _saveDevices() {
    try {
      localStorage.setItem(HOME_STORAGE_KEY, JSON.stringify(this.devices));
    } catch {
      // Ignorer
    }
  }

  _loadVeluxConfig() {
    try {
      const raw = localStorage.getItem(VELUX_CFG_KEY);
      if (raw) return { ...DEFAULT_VELUX_CONFIG, ...JSON.parse(raw) };
    } catch {
      // Fallback
    }
    return { ...DEFAULT_VELUX_CONFIG };
  }

  saveVeluxConfig(patch) {
    this.veluxConfig = { ...this.veluxConfig, ...patch };
    try {
      localStorage.setItem(VELUX_CFG_KEY, JSON.stringify(this.veluxConfig));
    } catch {
      // Ignorer
    }
    this._emit();
    return this.veluxConfig;
  }

  getVeluxConfig() {
    return { ...this.veluxConfig };
  }

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  _emit() {
    for (const cb of this.listeners) {
      try { cb(this.devices); } catch { /* ignore */ }
    }
  }

  getDevices() {
    return this.devices;
  }

  getDevice(id) {
    return this.devices.find((d) => d.id === id) || this.devices[0] || null;
  }

  getSelectedDevice() {
    return this.getDevice(this.selectedDeviceId);
  }

  selectDevice(id) {
    if (this.devices.some((d) => d.id === id)) {
      this.selectedDeviceId = id;
      this._emit();
    }
    return this.getSelectedDevice();
  }

  getRoomsGrouped() {
    const map = new Map();
    for (const dev of this.devices) {
      const room = (dev.room || 'Autres').trim();
      if (!map.has(room)) map.set(room, []);
      map.get(room).push(dev);
    }
    return Array.from(map.entries()).map(([room, devices]) => ({
      room,
      devices,
      avgPosition: Math.round(devices.reduce((s, d) => s + (d.position || 0), 0) / devices.length),
      hasOpeningWindow: devices.some((d) => d.hasWindow),
    }));
  }

  getSummary() {
    const total = this.devices.length;
    const veluxCount = this.devices.filter((d) => d.protocol === 'velux_active').length;
    const openingCount = this.devices.filter((d) => d.hasWindow).length;
    const shutterCount = this.devices.filter((d) => d.protocol === 'esp32' || d.protocol === 'openprofalux').length;
    const openCount = this.devices.filter((d) => d.position >= 80).length;
    const closedCount = this.devices.filter((d) => d.position <= 15).length;
    const windowsOpenCount = this.devices.filter((d) => d.hasWindow && d.windowPosition >= 10).length;
    const roomsCount = this.getRoomsGrouped().length;
    return {
      total,
      veluxCount,
      openingCount,
      shutterCount,
      openCount,
      closedCount,
      windowsOpenCount,
      roomsCount,
    };
  }

  syncPrimaryShutterPosition(pos, moving = false) {
    const primary = this.devices.find((d) => d.protocol === 'esp32') || this.devices.find((d) => d.id === 'shutter_3');
    if (!primary || !Number.isFinite(Number(pos))) return;
    const p = Math.max(0, Math.min(100, Math.round(Number(pos))));
    if (primary.position !== p || primary.moving !== Boolean(moving)) {
      primary.position = p;
      primary._posFloat = p;
      primary.moving = Boolean(moving);
      if (!moving) primary.targetPosition = p;
      this._saveDevices();
      this._emit();
    }
  }

  syncFromEspStatus(status) {
    if (!status) return false;
    let changed = false;
    const now = Date.now();

    const applyRemote = (dev, p, t, mv) => {
      const sinceCmd = now - (dev._lastLocalCmdMs || 0);
      if (sinceCmd < 3500) return;
      // Si l'appareil bouge déjà vers la même cible, ne corriger que si dérive > 8% (fluide, sans à-coups)
      if (dev.moving && mv && t === dev.targetPosition) {
        if (Math.abs(dev.position - p) > 8) {
          dev.position = p;
          dev._posFloat = p;
          changed = true;
        }
        return;
      }
      if (Math.abs(dev.position - p) >= 2 || dev.targetPosition !== t || dev.moving !== mv) {
        dev.position = p;
        dev._posFloat = p;
        dev.targetPosition = t;
        dev.moving = mv || (p !== t);
        changed = true;
      }
    };

    // 1. Volet Salon (Zigbee 3.0)
    const salon = this.devices.find((d) => d.protocol === 'esp32') || this.devices.find((d) => d.id === 'shutter_3');
    if (salon && Number.isFinite(Number(status.position))) {
      const p = Math.max(0, Math.min(100, Math.round(Number(status.position))));
      const t = Number.isFinite(Number(status.targetPosition)) ? Math.max(0, Math.min(100, Math.round(Number(status.targetPosition)))) : p;
      applyRemote(salon, p, t, Boolean(status.moving));
    }

    // 2. Volets 868 MHz (Cuisine, AncienBureau, PieceDuFond)
    if (Array.isArray(status.shutters868)) {
      for (const s868 of status.shutters868) {
        const dev = this.devices.find((d) => d.protocol === 'openprofalux' && String(d.openProfaluxId || '').toLowerCase() === String(s868.id || '').toLowerCase());
        if (!dev) continue;
        const p = Math.max(0, Math.min(100, Math.round(Number(s868.pos))));
        const t = Number.isFinite(Number(s868.target)) ? Math.max(0, Math.min(100, Math.round(Number(s868.target)))) : p;
        if (s868.remoteSerial && dev.remoteSerial !== s868.remoteSerial) {
          dev.remoteSerial = s868.remoteSerial;
          changed = true;
        }
        applyRemote(dev, p, t, Boolean(s868.moving));
      }
    }

    this.lastRxRemote = status.lastRxRemote || null;
    if (changed) {
      if (this.devices.some((d) => d.moving)) this._ensureAnimationLoop();
      this._saveDevices();
      this._emit();
    }
    return changed;
  }

  async _getCloudText4G(url) {
    if (typeof window !== 'undefined' && window.AndroidRelay && typeof window.AndroidRelay.get4g === 'function') {
      return await new Promise((resolve, reject) => {
        if (!window.__androidGetPending) window.__androidGetPending = new Map();
        const reqId = Math.floor(Math.random() * 1000000000);
        const timer = setTimeout(() => {
          window.__androidGetPending.delete(reqId);
          reject(new Error('timeout'));
        }, 6000);
        window.__onAndroidGetResult = (id, ok, _code, body) => {
          const entry = window.__androidGetPending.get(id);
          if (!entry) return;
          window.__androidGetPending.delete(id);
          clearTimeout(entry.timer);
          if (ok) entry.resolve(body || '');
          else entry.reject(new Error('http'));
        };
        window.__androidGetPending.set(reqId, { resolve, reject, timer });
        window.AndroidRelay.get4g(reqId, url);
      });
    }
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const target = isLocalServer ? `/proxy?target=${encodeURIComponent(url)}` : url;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(target, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }

  async syncFromCloud4GState() {
    try {
      const txt = await this._getCloudText4G(CLOUD_STATE_URL);
      if (!txt) return false;
      const lines = txt.trim().split('\n').filter(Boolean);
      let latest = null;
      for (let i = lines.length - 1; i >= 0; --i) {
        try {
          const obj = JSON.parse(lines[i]);
          if (obj.event === 'message' && obj.message) {
            latest = JSON.parse(obj.message);
            break;
          }
        } catch { /* ignore */ }
      }
      if (!latest) return false;
      return this.syncFromEspStatus({
        position: latest.salon,
        targetPosition: latest.salonTarget,
        moving: latest.salon !== latest.salonTarget,
        shutters868: Array.isArray(latest.s868) ? latest.s868 : [],
      });
    } catch {
      return false;
    }
  }

  async syncVeluxLivePositions() {
    try {
      const res = await this._callVeluxBridge('/velux/status');
      if (!res || !res.ok || !Array.isArray(res.accessories)) return false;
      const now = Date.now();
      let changed = false;
      for (const acc of res.accessories) {
        const pos = Number(acc.currentPosition ?? acc.position);
        const tgt = Number(acc.targetPosition ?? pos);
        const accMoving = Boolean(acc.moving) || (Number.isFinite(tgt) && Math.abs(tgt - pos) >= 2);
        if (!Number.isFinite(pos)) continue;
        const p = Math.max(0, Math.min(100, Math.round(pos)));
        const t = Number.isFinite(tgt) ? Math.max(0, Math.min(100, Math.round(tgt))) : p;

        for (const dev of this.devices) {
          if (dev.protocol !== 'velux_active') continue;
          const sinceCmd = now - (dev._lastLocalCmdMs || 0);

          if (dev.hapShutter && dev.hapShutter.aid === acc.aid) {
            if (sinceCmd < 3000) continue;
            if (dev.moving && accMoving && t === dev.targetPosition) {
              if (Math.abs(dev.position - p) > 8) {
                dev.position = p;
                dev._posFloat = p;
                changed = true;
              }
            } else if (Math.abs(dev.position - p) >= 2 || dev.targetPosition !== t || dev.moving !== accMoving) {
              dev.position = p;
              dev._posFloat = p;
              dev.targetPosition = t;
              dev.moving = accMoving;
              changed = true;
            }
          }
          if (dev.hasWindow && dev.hapWindow && dev.hapWindow.aid === acc.aid) {
            if (sinceCmd < 3000) continue;
            if (Math.abs(dev.windowPosition - p) >= 2 || dev.targetWindowPosition !== t) {
              dev.windowPosition = p;
              dev._winPosFloat = p;
              dev.targetWindowPosition = t;
              if (accMoving) dev.moving = true;
              changed = true;
            }
          }
        }
      }
      if (changed) {
        if (this.devices.some((d) => d.moving)) this._ensureAnimationLoop();
        this._saveDevices();
        this._emit();
      }
      return changed;
    } catch {
      return false;
    }
  }

  async bindPhysicalRemote(openProfaluxId, serial = '') {
    const base = (this.openProfaluxConfig?.host || 'http://192.168.1.50').replace(/\/+$/, '');
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const url = isLocalServer
      ? `/proxy?target=${encodeURIComponent(`${base}/api/cc1101/bind-remote`)}`
      : `${base}/api/cc1101/bind-remote`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: openProfaluxId, serial }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
  }

  updateDeviceMeta(id, patch) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) dev.name = patch.name.trim();
    if (typeof patch.room === 'string' && patch.room.trim()) dev.room = patch.room.trim();
    if (typeof patch.protocol === 'string') {
      dev.protocol = patch.protocol;
      if (!patch.brand) {
        dev.brand = patch.protocol === 'velux_active'
          ? 'VELUX ACTIVE'
          : patch.protocol === 'openprofalux'
            ? 'OpenProfalux 868'
            : 'Profalux Zigbee';
      }
    }
    if (typeof patch.openProfaluxId === 'string') dev.openProfaluxId = patch.openProfaluxId.trim();
    if (typeof patch.brand === 'string') dev.brand = patch.brand.trim() || (dev.protocol === 'velux_active' ? 'VELUX ACTIVE' : 'Volet roulant');
    if (typeof patch.hasWindow === 'boolean') dev.hasWindow = patch.hasWindow;
    if (typeof patch.host === 'string') dev.host = patch.host.trim();
    if (typeof patch.scheduleMode === 'string') dev.scheduleMode = patch.scheduleMode;
    this._saveDevices();
    this._emit();
    return dev;
  }

  addDevice({ name, room, protocol = 'velux_active', hasWindow = false, host = '', openProfaluxId = '', scheduleMode = 'shared' }) {
    const id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const defaultBrand = protocol === 'velux_active'
      ? 'VELUX ACTIVE'
      : protocol === 'openprofalux'
        ? 'OpenProfalux 868'
        : 'Profalux Zigbee Z300';
    const dev = {
      id,
      name: (name || 'Nouvel équipement').trim(),
      room: (room || 'Pièce').trim(),
      protocol,
      brand: defaultBrand,
      hasWindow: Boolean(hasWindow && protocol === 'velux_active'),
      position: 100,
      targetPosition: 100,
      windowPosition: 0,
      targetWindowPosition: 0,
      moving: false,
      host: host.trim(),
      openProfaluxId: (openProfaluxId || '').trim(),
      scheduleMode: scheduleMode === 'custom' ? 'custom' : 'shared',
    };
    this.devices.push(dev);
    this._saveDevices();
    this._emit();
    return dev;
  }

  removeDevice(id) {
    if (this.devices.length <= 1) return false;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.selectedDeviceId === id) {
      this.selectedDeviceId = this.devices[0].id;
    }
    this._saveDevices();
    this._emit();
    return true;
  }

  setAllScheduleMode(mode) {
    const m = mode === 'custom' ? 'custom' : 'shared';
    for (const d of this.devices) d.scheduleMode = m;
    this._saveDevices();
    this._emit();
  }

  async _sendCloudRelay4G(payloadObj) {
    const body = JSON.stringify({ key: CLOUD_RELAY_SECRET, ...payloadObj });

    // Pont natif Android (HttpURLConnection sans en-tête Origin bloqué par ntfy.sh)
    if (typeof window !== 'undefined' && window.AndroidRelay && typeof window.AndroidRelay.post4g === 'function') {
      return await new Promise((resolve, reject) => {
        if (!window.__androidRelayPending) window.__androidRelayPending = new Map();
        const reqId = Math.floor(Math.random() * 1000000000);
        const timer = setTimeout(() => {
          window.__androidRelayPending.delete(reqId);
          reject(new Error('Relais 4G : délai dépassé (7s)'));
        }, 7000);
        window.__onAndroidRelayResult = (id, ok, code, errMsg) => {
          const entry = window.__androidRelayPending.get(id);
          if (!entry) return;
          window.__androidRelayPending.delete(id);
          clearTimeout(entry.timer);
          if (ok) entry.resolve({ ok: true, via: 'cloud_4g' });
          else entry.reject(new Error(`Relais 4G refusé (${errMsg || 'HTTP ' + code})`));
        };
        window.__androidRelayPending.set(reqId, { resolve, reject, timer });
        try {
          window.AndroidRelay.post4g(reqId, CLOUD_RELAY_URL, body);
        } catch (err) {
          window.__androidRelayPending.delete(reqId);
          clearTimeout(timer);
          reject(new Error(`Relais 4G natif : ${err?.message || 'erreur'}`));
        }
      });
    }

    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const targets = isLocalServer
      ? [`/proxy?target=${encodeURIComponent(CLOUD_RELAY_URL)}`, CLOUD_RELAY_URL]
      : [CLOUD_RELAY_URL];

    let lastErr = null;
    for (const u of targets) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const res = await fetch(u, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body,
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (res.ok) return { ok: true, via: 'cloud_4g' };
        let detail = '';
        try { detail = (await res.text()).slice(0, 80); } catch { /* ignore */ }
        lastErr = new Error(`Relais 4G refusé (HTTP ${res.status}${detail ? ': ' + detail : ''})`);
      } catch (err) {
        lastErr = err?.name === 'AbortError'
          ? new Error('Relais 4G : délai dépassé (6s)')
          : new Error(`Relais 4G inaccessible (${err?.message || 'réseau'})`);
      }
    }
    throw lastErr || new Error('Relais 4G indisponible');
  }

  async controlDevice(id, action, value = null, { channel = 'shutter' } = {}) {
    const dev = this.devices.find((d) => d.id === id);
    if (!dev) return null;
    dev._lastLocalCmdMs = Date.now();
    let via = 'wifi';
    const skipLocalFor4g = (this._prefer4gUntil || 0) > Date.now();

    // 1. Si c'est un volet roulant Profalux sur l'ESP32-C6 (Wi-Fi local + secours automatique Relais 4G HTTPS)
    const conn = this.primaryApi?.getConnection?.() || { simulationMode: true };
    if (dev.protocol === 'esp32' && channel === 'shutter') {
      const espShutters = this.devices.filter((d) => d.protocol === 'esp32');
      const espIndex = espShutters.length <= 1 ? -1 : Math.max(0, espShutters.findIndex((d) => d.id === dev.id));
      const hasRealHost = Boolean(dev.host && /^https?:\/\//i.test(dev.host));
      if (!conn.simulationMode || hasRealHost) {
        const base = (dev.host || conn.host || 'http://192.168.1.50').replace(/\/+$/, '');
        const cleanVal = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        const payload = action === 'position'
          ? { action, value: cleanVal, shutterIndex: espIndex }
          : { action, shutterIndex: espIndex };
        const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
        const url = isLocalServer
          ? `/proxy?target=${encodeURIComponent(`${base}/api/control`)}`
          : `${base}/api/control`;
        let localOk = false;
        if (!skipLocalFor4g) {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 2000);
            const r = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: ctrl.signal,
            });
            clearTimeout(timer);
            localOk = r.ok;
          } catch {
            localOk = false;
          }
        }
        if (!localOk) {
          this._prefer4gUntil = Date.now() + 45000;
          await this._sendCloudRelay4G({ target: 'esp32', action, value: cleanVal });
          via = '4g';
        }
      } else if (espIndex <= 0 && this.primaryApi) {
        await this.primaryApi.control(action, value);
      }
    }

    // 2. Si c'est un volet OpenProfalux 868 MHz (Wi-Fi local + secours automatique Relais 4G via l'ESP32-C6)
    if (dev.protocol === 'openprofalux' && channel === 'shutter' && !this.openProfaluxConfig.simulationMode) {
      const base = (dev.host || this.openProfaluxConfig.host || 'http://192.168.1.50').replace(/\/+$/, '');
      const cmd = action === 'open' ? 'up' : action === 'close' ? 'down' : action === 'stop' ? 'stop' : (Number(value) >= 50 ? 'up' : 'down');
      const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
      const url = isLocalServer
        ? `/proxy?target=${encodeURIComponent(`${base}/api/shutter`)}`
        : `${base}/api/shutter`;
      let localOk = false;
      if (!skipLocalFor4g) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2500);
          const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: dev.openProfaluxId || dev.name, cmd }),
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          localOk = r.ok;
        } catch {
          localOk = false;
        }
      }
      if (!localOk) {
        this._prefer4gUntil = Date.now() + 45000;
        await this._sendCloudRelay4G({
          target: 'openprofalux',
          id: dev.openProfaluxId || dev.name,
          cmd,
          host: base,
        });
        via = '4g';
      }
    }

    // 3. Si VELUX ACTIVE connecté en mode réel (Pont HomeKit local /velux/control)
    if (dev.protocol === 'velux_active' && !this.veluxConfig.simulationMode) {
      const hapTarget = channel === 'window' ? dev.hapWindow : dev.hapShutter;
      if (hapTarget && hapTarget.aid != null && hapTarget.targetPosIid != null) {
        const targetPos =
          action === 'open'
            ? 100
            : action === 'close'
              ? 0
              : Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        const veluxRes = await this._callVeluxBridge('/velux/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            aid: hapTarget.aid,
            targetPosIid: hapTarget.targetPosIid,
            holdIid: hapTarget.holdIid ?? null,
            action,
            position: targetPos,
          }),
        });
        if (!veluxRes || !veluxRes.ok) {
          throw new Error(veluxRes?.error || 'Impossible de commander le VELUX réel');
        }
        if (action === 'stop' && Number.isFinite(veluxRes.position)) {
          if (channel === 'window' && dev.hasWindow) {
            dev.windowPosition = Math.round(veluxRes.position);
            dev.targetWindowPosition = dev.windowPosition;
          } else {
            dev.position = Math.round(veluxRes.position);
            dev.targetPosition = dev.position;
          }
          dev.moving = false;
        }
      }
    }

    // 4. Mise à jour fluide de l'état local / simulation
    if (channel === 'window' && dev.hasWindow) {
      if (action === 'stop') {
        dev.targetWindowPosition = dev.windowPosition;
        dev.moving = false;
      } else {
        const target = action === 'open' ? 100 : action === 'close' ? 0 : Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        dev.targetWindowPosition = target;
        dev.moving = true;
      }
    } else {
      if (action === 'stop') {
        dev.targetPosition = dev.position;
        dev.moving = false;
      } else {
        const target = action === 'open' ? 100 : action === 'close' ? 0 : Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        dev.targetPosition = target;
        dev.moving = true;
      }
    }

    this._ensureAnimationLoop();
    this._saveDevices();
    this._emit();
    return { ok: true, via, device: dev };
  }

  async controlGroup(scope, action, value = null, { channel = 'shutter' } = {}) {
    const targets = this.resolveTargetDevices(scope);
    const ch = scope === 'velux_windows' ? 'window' : channel;

    // Envoi groupé atomique en 1 seule requête HomeKit pour tous les VELUX réels (zéro collision TCP !)
    if (!this.veluxConfig.simulationMode && action !== 'stop') {
      const batchItems = [];
      for (const d of targets) {
        if (d.protocol !== 'velux_active') continue;
        if (ch === 'window' && !d.hasWindow) continue;
        const hapTarget = ch === 'window' ? d.hapWindow : d.hapShutter;
        if (hapTarget && hapTarget.aid != null && hapTarget.targetPosIid != null) {
          batchItems.push({
            aid: hapTarget.aid,
            targetPosIid: hapTarget.targetPosIid,
            action,
            position: value,
          });
        }
      }
      if (batchItems.length > 0) {
        await this._callVeluxBridge('/velux/control-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: batchItems }),
        });
      }
    }

    const pendingControls = [];
    for (const d of targets) {
      if (ch === 'window' && !d.hasWindow) continue;
      if (d.protocol === 'velux_active' && !this.veluxConfig.simulationMode && action !== 'stop') {
        // Déjà envoyé dans le batch atomique : mettre à jour l'état visuel
        const target = action === 'open' ? 100 : action === 'close' ? 0 : Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
        if (ch === 'window') d.targetWindowPosition = target;
        else d.targetPosition = target;
        d.moving = true;
      } else {
        pendingControls.push(this.controlDevice(d.id, action, value, { channel: ch }));
      }
    }
    if (pendingControls.length > 0) {
      await Promise.allSettled(pendingControls);
    }
    this._ensureAnimationLoop();
    this._saveDevices();
    this._emit();
    return targets.length;
  }

  resolveTargetDevices(scope) {
    if (!scope || scope === 'all') return this.devices;
    if (scope === 'shutters') return this.devices.filter((d) => d.protocol === 'esp32' || d.protocol === 'openprofalux');
    if (scope === 'velux') return this.devices.filter((d) => d.protocol === 'velux_active');
    if (scope === 'velux_windows') return this.devices.filter((d) => d.hasWindow);
    if (scope.startsWith('room:')) {
      const roomName = scope.slice(5);
      return this.devices.filter((d) => d.room === roomName);
    }
    const single = this.devices.find((d) => d.id === scope);
    return single ? [single] : this.devices;
  }

  getTargetLabel(scope) {
    if (!scope || scope === 'all') return 'Toute la maison';
    if (scope === 'shutters') return 'Volets roulants (4)';
    if (scope === 'velux') return 'Tous les VELUX (6)';
    if (scope === 'velux_windows') return 'Fenêtres VELUX (2)';
    if (scope.startsWith('room:')) return scope.slice(5);
    const dev = this.devices.find((d) => d.id === scope);
    return dev ? dev.name : 'Toute la maison';
  }

  async _callVeluxBridge(route, options = {}) {
    const urls = [];
    if (typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
      urls.push(route);
      if (window.location.port !== '8765') {
        urls.push(`http://127.0.0.1:8765${route}`);
      }
    }
    const pcBridge = (this.veluxConfig?.pcBridgeUrl || 'http://192.168.1.100:8765').replace(/\/+$/, '');
    if (pcBridge && !urls.includes(`${pcBridge}${route}`)) {
      urls.push(`${pcBridge}${route}`);
    }
    let lastErr = null;
    let lastJson = null;
    const isPost = String(options.method || 'GET').toUpperCase() === 'POST';
    const timeoutMs = isPost ? 8000 : 5000;
    for (const u of urls) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        const res = await fetch(u, { ...options, cache: 'no-store', signal: ctrl.signal });
        clearTimeout(timer);
        const json = await res.json();
        if (res.ok || (res.status !== 502 && res.status !== 503 && res.status !== 504)) {
          return json;
        }
        lastJson = json;
      } catch (err) {
        lastErr = err;
      }
    }
    if (lastJson) return lastJson;
    // Fallback relais 4G / Wi-Fi Invité pour les commandes VELUX (/velux/control et /velux/control-batch)
    if (isPost && (route === '/velux/control' || route === '/velux/control-batch')) {
      try {
        const parsed = typeof options.body === 'string' ? JSON.parse(options.body) : {};
        const ok4g = await this._sendCloudRelay4G({ target: 'velux', ...parsed });
        if (ok4g) {
          return { ok: true, via: '4g', relay: true };
        }
      } catch { /* ignore */ }
    }
    if (lastErr?.name === 'AbortError') {
      return { ok: false, error: 'Passerelle VELUX lente à répondre — réessaie dans 2 secondes.' };
    }
    return { ok: false, error: 'VELUX disponible uniquement sur le Wi-Fi de la maison (PC allumé ou Raspberry Pi).' };
  }

  async getVeluxBridgeStatus() {
    return this._callVeluxBridge('/velux/status');
  }

  async discoverVeluxBridge() {
    return this._callVeluxBridge('/velux/discover');
  }

  async pairVeluxWithPin(pin) {
    const res = await this._callVeluxBridge('/velux/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    if (res && res.ok) {
      this.saveVeluxConfig({ simulationMode: false, connected: true, bridgeType: 'homekit_local' });
      if (Array.isArray(res.accessories) && res.accessories.length > 0) {
        this.mapRealVeluxAccessories(res.accessories);
      }
    }
    return res;
  }

  async unpairVeluxBridge() {
    const res = await this._callVeluxBridge('/velux/unpair', { method: 'POST' });
    this.saveVeluxConfig({ simulationMode: true, connected: false });
    return res;
  }

  mapRealVeluxAccessories(accessories = []) {
    const shutters = accessories.filter((a) => a.kind === 'shutter');
    const windows = accessories.filter((a) => a.kind === 'window');
    const veluxDevs = this.devices.filter((d) => d.protocol === 'velux_active');

    // Associe chaque store/volet HomeKit réel aux appareils VELUX de la maison (par nom similaire ou dans l'ordre)
    const usedShutters = new Set();
    for (const dev of veluxDevs) {
      if (dev.hapShutter) {
        const stillExists = shutters.find((s) => s.aid === dev.hapShutter.aid && s.targetPosIid === dev.hapShutter.targetPosIid);
        if (stillExists) {
          dev.position = Math.round(stillExists.position);
          dev.targetPosition = Math.round(stillExists.targetPosition);
          usedShutters.add(stillExists.key);
        }
      }
    }
    for (const dev of veluxDevs) {
      if (!dev.hapShutter) {
        const next = shutters.find((s) => !usedShutters.has(s.key));
        if (next) {
          dev.hapShutter = { aid: next.aid, targetPosIid: next.targetPosIid, holdIid: next.holdIid, name: next.name };
          dev.position = Math.round(next.position);
          dev.targetPosition = Math.round(next.targetPosition);
          usedShutters.add(next.key);
        }
      }
    }

    // Associe les 2 fenêtres de toit ouvrantes HomeKit réelles aux appareils avec hasWindow=true
    const winDevs = veluxDevs.filter((d) => d.hasWindow);
    const usedWins = new Set();
    for (const dev of winDevs) {
      if (dev.hapWindow) {
        const still = windows.find((w) => w.aid === dev.hapWindow.aid && w.targetPosIid === dev.hapWindow.targetPosIid);
        if (still) {
          dev.windowPosition = Math.round(still.position);
          dev.targetWindowPosition = Math.round(still.targetPosition);
          usedWins.add(still.key);
        }
      }
    }
    for (const dev of winDevs) {
      if (!dev.hapWindow) {
        const next = windows.find((w) => !usedWins.has(w.key));
        if (next) {
          dev.hapWindow = { aid: next.aid, targetPosIid: next.targetPosIid, holdIid: next.holdIid, name: next.name };
          dev.windowPosition = Math.round(next.position);
          dev.targetWindowPosition = Math.round(next.targetPosition);
          usedWins.add(next.key);
        }
      }
    }

    this._saveDevices();
    this._emit();
    return { mappedShutters: usedShutters.size, mappedWindows: usedWins.size };
  }

  _getTravelTimeSec(dev, isWindow = false) {
    if (isWindow) return Number(dev.windowTravelTimeSec) > 0 ? Number(dev.windowTravelTimeSec) : 18;
    if (Number(dev.travelTimeSec) > 0) return Number(dev.travelTimeSec);
    if (dev.id === 'shutter_3' || dev.protocol === 'esp32') return 28;
    if (dev.id === 'shutter_2' || dev.openProfaluxId === 'Cuisine') return 26;
    if (dev.protocol === 'openprofalux') return 24;
    return 22;
  }

  _ensureAnimationLoop() {
    if (this._animTimer) return;
    this._lastAnimMs = Date.now();
    this._animTimer = setInterval(() => {
      const now = Date.now();
      const dtSec = Math.max(0.05, Math.min(1.0, (now - (this._lastAnimMs || now)) / 1000));
      this._lastAnimMs = now;
      let anyMoving = false;
      for (const dev of this.devices) {
        let devMoving = false;
        if (dev.position !== dev.targetPosition) {
          if (typeof dev._posFloat !== 'number' || Math.abs(dev._posFloat - dev.position) > 1.5) {
            dev._posFloat = dev.position;
          }
          const speed = 100 / this._getTravelTimeSec(dev, false);
          const diff = dev.targetPosition - dev._posFloat;
          const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * dtSec);
          dev._posFloat += step;
          dev.position = Math.round(dev._posFloat);
          if (Math.abs(dev.targetPosition - dev._posFloat) < 0.2) {
            dev._posFloat = dev.targetPosition;
            dev.position = dev.targetPosition;
          } else {
            devMoving = true;
          }
        } else {
          dev._posFloat = dev.position;
        }
        if (dev.hasWindow && dev.windowPosition !== dev.targetWindowPosition) {
          if (typeof dev._winPosFloat !== 'number' || Math.abs(dev._winPosFloat - dev.windowPosition) > 1.5) {
            dev._winPosFloat = dev.windowPosition;
          }
          const speed = 100 / this._getTravelTimeSec(dev, true);
          const diff = dev.targetWindowPosition - dev._winPosFloat;
          const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * dtSec);
          dev._winPosFloat += step;
          dev.windowPosition = Math.round(dev._winPosFloat);
          if (Math.abs(dev.targetWindowPosition - dev._winPosFloat) < 0.2) {
            dev._winPosFloat = dev.targetWindowPosition;
            dev.windowPosition = dev.targetWindowPosition;
          } else {
            devMoving = true;
          }
        } else if (dev.hasWindow) {
          dev._winPosFloat = dev.windowPosition;
        }
        dev.moving = devMoving;
        if (devMoving) anyMoving = true;
      }

      if (!anyMoving) {
        clearInterval(this._animTimer);
        this._animTimer = null;
        this._saveDevices();
      }
      this._emit();
    }, 200);
  }

  // ==========================================================================
  // CHAUFFAGES FIL PILOTE (NodOn SIN-4-FP-21 Zigbee) & CHAUFFE-EAU (Shelly)
  // ==========================================================================
  getClimateState() {
    if (!this._climate) {
      try {
        const raw = localStorage.getItem(CLIMATE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.heaters) && Array.isArray(parsed?.waterHeaters)) {
            // Migration douce : Chauffe-eau Bas = Sonoff orb-ZBW1 (Zigbee), Haut = Shelly Wi-Fi
            parsed.waterHeaters = parsed.waterHeaters.map((w) => {
              if (w.id === 'wh_bas' && !w.protocol) {
                return { ...w, protocol: 'zigbee', addr: w.addr || '', endpoint: w.endpoint || 1 };
              }
              if (!w.protocol) {
                return { ...w, protocol: 'shelly' };
              }
              return w;
            });
            this._climate = parsed;
          }
        }
      } catch { /* ignore */ }
      if (!this._climate) {
        this._climate = JSON.parse(JSON.stringify(DEFAULT_CLIMATE_DEVICES));
      }
    }
    return this._climate;
  }

  _saveClimate() {
    if (!this._climate) return;
    try {
      localStorage.setItem(CLIMATE_STORAGE_KEY, JSON.stringify(this._climate));
    } catch { /* ignore */ }
    this._emit();
  }

  updateHeaterConfig(id, patch) {
    const st = this.getClimateState();
    const h = st.heaters.find((x) => x.id === id);
    if (!h) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) h.name = patch.name.trim();
    if (typeof patch.room === 'string' && patch.room.trim()) h.room = patch.room.trim();
    if (typeof patch.addr === 'string') h.addr = patch.addr.trim();
    if (patch.endpoint != null) h.endpoint = Math.max(1, Math.min(240, Number(patch.endpoint) || 1));
    this._saveClimate();
    return h;
  }

  updateWaterHeaterConfig(id, patch) {
    const st = this.getClimateState();
    const w = st.waterHeaters.find((x) => x.id === id);
    if (!w) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) w.name = patch.name.trim();
    if (typeof patch.room === 'string' && patch.room.trim()) w.room = patch.room.trim();
    if (typeof patch.host === 'string') w.host = patch.host.trim();
    if (typeof patch.addr === 'string') w.addr = patch.addr.trim();
    if (patch.endpoint != null) w.endpoint = Math.max(1, Math.min(240, Number(patch.endpoint) || 1));
    this._saveClimate();
    return w;
  }

  async setHeaterMode(id, mode) {
    const st = this.getClimateState();
    const h = st.heaters.find((x) => x.id === id);
    if (!h) return { ok: false, error: 'Radiateur introuvable' };
    h.mode = mode;
    this._saveClimate();

    if (!h.addr) {
      return { ok: true, simulated: true, mode };
    }
    const base = this._getEsp32BaseUrl();
    const url = this._buildEsp32Url('/api/heater', base);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addr: h.addr, endpoint: h.endpoint || 1, mode }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.ok) return { ok: true, via: 'local' };
    } catch { /* fallback 4G */ }

    const ok4g = await this._sendCloudRelay4G({ target: 'heater', addr: h.addr, endpoint: h.endpoint || 1, mode });
    return ok4g ? { ok: true, via: '4g' } : { ok: false, error: 'ESP32-C6 et relais 4G injoignables' };
  }

  _getEsp32BaseUrl() {
    const conn = this.primaryApi?.getConnection?.();
    const host = conn?.host || this.openProfaluxConfig?.host || 'http://192.168.1.50';
    return String(host).trim().replace(/\/+$/, '');
  }

  _buildEsp32Url(route, baseOverride = null) {
    const base = (baseOverride || this._getEsp32BaseUrl()).replace(/\/+$/, '');
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const target = `${base}${route}`;
    return isLocalServer ? `/proxy?target=${encodeURIComponent(target)}` : target;
  }

  async boostHeater(id, durationMin = 30) {
    const st = this.getClimateState();
    const h = st.heaters.find((x) => x.id === id);
    if (!h) return { ok: false, error: 'Radiateur introuvable' };

    const mins = Math.max(1, Math.min(240, Math.round(Number(durationMin) || 30)));
    h.mode = 'comfort';
    h.boostUntil = Date.now() + mins * 60 * 1000;
    this._saveClimate();

    if (!this._boostTimers) this._boostTimers = new Map();
    const prevTimer = this._boostTimers.get(`heater:${id}`);
    if (prevTimer) clearTimeout(prevTimer);
    this._boostTimers.set(`heater:${id}`, setTimeout(() => {
      this._boostTimers.delete(`heater:${id}`);
      const cur = this.getClimateState().heaters.find((x) => x.id === id);
      if (cur) {
        cur.boostUntil = 0;
        this.setHeaterMode(id, 'off').catch(() => {});
      }
    }, mins * 60 * 1000));

    // Tenter l'endpoint dédié ESP32 /api/heater/boost
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(this._buildEsp32Url('/api/heater/boost'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: h.id, addr: h.addr || '', endpoint: h.endpoint || 1, durationMin: mins }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.ok) return { ok: true, via: 'esp32_boost', durationMin: mins };
    } catch { /* fallback vers setHeaterMode */ }

    const fallback = await this.setHeaterMode(id, 'comfort');
    return { ...fallback, durationMin: mins, fallbackTimer: true };
  }

  async boostWaterHeater(id, durationMin = 60) {
    const st = this.getClimateState();
    const w = st.waterHeaters.find((x) => x.id === id);
    if (!w) return { ok: false, error: 'Chauffe-eau introuvable' };

    const mins = Math.max(1, Math.min(360, Math.round(Number(durationMin) || 60)));
    w.on = true;
    w.boostUntil = Date.now() + mins * 60 * 1000;
    this._saveClimate();

    if (!this._boostTimers) this._boostTimers = new Map();
    const prevTimer = this._boostTimers.get(`wh:${id}`);
    if (prevTimer) clearTimeout(prevTimer);
    this._boostTimers.set(`wh:${id}`, setTimeout(() => {
      this._boostTimers.delete(`wh:${id}`);
      const cur = this.getClimateState().waterHeaters.find((x) => x.id === id);
      if (cur) {
        cur.boostUntil = 0;
        this.setWaterHeaterState(id, false).catch(() => {});
      }
    }, mins * 60 * 1000));

    // Tenter l'endpoint dédié ESP32 (/api/heater/boost pour Zigbee, /api/shelly/boost pour Shelly)
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2500);
      const isZigbee = w.protocol === 'zigbee';
      const endpoint = isZigbee ? '/api/heater/boost' : '/api/shelly/boost';
      const payload = isZigbee
        ? { id: w.id, addr: w.addr || '', endpoint: w.endpoint || 1, durationMin: mins }
        : { id: w.id, host: w.host || '', durationMin: mins };
      const res = await fetch(this._buildEsp32Url(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.ok) return { ok: true, via: 'esp32_boost', durationMin: mins };
    } catch { /* fallback vers setWaterHeaterState */ }

    const fallback = await this.setWaterHeaterState(id, true);
    return { ...fallback, durationMin: mins, fallbackTimer: true };
  }

  async setAllWaterHeatersState(turnOn) {
    const st = this.getClimateState();
    await Promise.allSettled(st.waterHeaters.map((w) => this.setWaterHeaterState(w.id, turnOn)));
    return st.waterHeaters.length;
  }

  // ==========================================================================
  // PLANNING CHAUFFAGE (/api/heater-schedules + localStorage)
  // ==========================================================================
  getHeaterSchedules() {
    if (!this._heaterSchedules) {
      try {
        const raw = localStorage.getItem(HEATER_SCHEDULES_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) this._heaterSchedules = parsed;
        }
      } catch { /* ignore */ }
      if (!this._heaterSchedules) this._heaterSchedules = [];
    }
    return this._heaterSchedules;
  }

  async saveHeaterSchedules(schedules) {
    this._heaterSchedules = Array.isArray(schedules) ? schedules : [];
    try {
      localStorage.setItem(HEATER_SCHEDULES_KEY, JSON.stringify(this._heaterSchedules));
    } catch { /* ignore */ }
    this._emit();

    try {
      await this._fetchJsonQuiet(this._buildEsp32Url('/api/heater-schedules'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedules: this._heaterSchedules }),
      });
    } catch { /* ignore si ESP32 hors ligne */ }
    try {
      await this.syncToRemote({ triggerDownload: false });
    } catch { /* ignore */ }
    return this._heaterSchedules;
  }

  async loadHeaterSchedulesFromRemote() {
    const data = await this._fetchJsonQuiet(this._buildEsp32Url('/api/heater-schedules'));
    const list = Array.isArray(data) ? data : Array.isArray(data?.schedules) ? data.schedules : null;
    if (list && list.length > 0) {
      this._heaterSchedules = list;
      try {
        localStorage.setItem(HEATER_SCHEDULES_KEY, JSON.stringify(this._heaterSchedules));
      } catch { /* ignore */ }
      this._emit();
      return true;
    }
    return false;
  }

  // ==========================================================================
  // CONFIGURATION VACANCES (/api/vacation-config + localStorage)
  // ==========================================================================
  getVacationConfig() {
    if (!this._vacationConfig) {
      try {
        const raw = localStorage.getItem(VACATION_CFG_KEY);
        if (raw) this._vacationConfig = JSON.parse(raw);
      } catch { /* ignore */ }
      if (!this._vacationConfig || typeof this._vacationConfig !== 'object') {
        this._vacationConfig = { active: false, returnDate: '' };
      }
    }
    return { ...this._vacationConfig };
  }

  async saveVacationConfig(patch = {}) {
    this._vacationConfig = { ...this.getVacationConfig(), ...patch };
    try {
      localStorage.setItem(VACATION_CFG_KEY, JSON.stringify(this._vacationConfig));
    } catch { /* ignore */ }

    try {
      await this._fetchJsonQuiet(this._buildEsp32Url('/api/vacation-config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this._vacationConfig),
      });
    } catch { /* ignore si ESP32 hors ligne */ }
    return { ...this._vacationConfig };
  }

  async loadVacationConfigFromRemote() {
    const data = await this._fetchJsonQuiet(this._buildEsp32Url('/api/vacation-config'));
    if (data && typeof data === 'object' && ('returnDate' in data || 'active' in data)) {
      this._vacationConfig = {
        active: Boolean(data.active),
        returnDate: typeof data.returnDate === 'string' ? data.returnDate : '',
      };
      try {
        localStorage.setItem(VACATION_CFG_KEY, JSON.stringify(this._vacationConfig));
      } catch { /* ignore */ }
      return this.getVacationConfig();
    }
    return this.getVacationConfig();
  }

  // ==========================================================================
  // MISE À JOUR OTA SANS FIL (POST /api/ota)
  // ==========================================================================
  async uploadOtaFirmware(file) {
    if (!file) throw new Error('Aucun fichier .bin sélectionné');
    const url = this._buildEsp32Url('/api/ota');
    const buf = await file.arrayBuffer();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': file.name || 'firmware.bin',
        },
        body: buf,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const text = await res.text().catch(() => '');
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `Erreur OTA HTTP ${res.status}`);
      }
      return { ok: true, ...data };
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        throw new Error('Délai OTA dépassé (90 s)');
      }
      throw err;
    }
  }

  async setAllHeatersMode(mode) {
    const st = this.getClimateState();
    await Promise.allSettled(st.heaters.map((h) => this.setHeaterMode(h.id, mode)));
    return st.heaters.length;
  }

  async setWaterHeaterState(id, turnOn) {
    const st = this.getClimateState();
    const w = st.waterHeaters.find((x) => x.id === id);
    if (!w) return { ok: false, error: 'Chauffe-eau introuvable' };
    w.on = Boolean(turnOn);
    this._saveClimate();

    // Chauffe-eau Bas : interrupteur Sonoff orb-ZBW1 (Zigbee On/Off via ESP32-C6)
    if (w.protocol === 'zigbee') {
      if (!w.addr) return { ok: false, error: `Adresse Zigbee non configurée pour ${w.name} (appuie sur ✎ après appairage).` };
      const mode = w.on ? 'comfort' : 'off';
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const res = await fetch(this._buildEsp32Url('/api/heater'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ addr: w.addr, endpoint: w.endpoint || 1, mode }),
          signal: ctrl.signal,
        });
        clearTimeout(t);
        if (res.ok) return { ok: true, via: 'local' };
      } catch { /* fallback 4G */ }

      const ok4g = await this._sendCloudRelay4G({ target: 'heater', addr: w.addr, endpoint: w.endpoint || 1, mode });
      return ok4g ? { ok: true, via: '4g' } : { ok: false, error: 'ESP32-C6 et relais 4G injoignables' };
    }

    // Chauffe-eau Haut : Shelly 1 Mini Gen3 (Wi-Fi local + relais 4G)
    const rawHost = (w.host || '').trim().replace(/\/+$/, '');
    if (!rawHost) return { ok: true, simulated: true };
    const host = /^https?:\/\//i.test(rawHost) ? rawHost : `http://${rawHost}`;
    const targetUrl = `${host}/rpc/Switch.Set?id=0&on=${w.on ? 'true' : 'false'}`;
    const isLocalServer = typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
    const url = isLocalServer ? `/proxy?target=${encodeURIComponent(targetUrl)}` : targetUrl;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 2400);
      const res = await fetch(url, { method: 'GET', signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) return { ok: true, via: 'local' };
    } catch { /* fallback 4G */ }

    const ok4g = await this._sendCloudRelay4G({ target: 'shelly', host, on: w.on ? 'true' : 'false' });
    return ok4g ? { ok: true, via: '4g' } : { ok: false, error: `Shelly injoignable sur ${host}` };
  }
}
