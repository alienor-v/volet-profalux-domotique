import { CITIES, computeSunTimes, formatMinutes, getSevenDayForecast } from './solar.js';
import { VoletApi } from './api.js';
import { DAYS_FR, PRESETS, evaluateRuleTime, getNextScheduledEvent, createEmptyRule } from './scheduler.js';
import { HomeManager, SCHEDULE_TARGETS, PILOT_WIRE_MODES } from './home.js';

const THEME_KEY = 'volet_profalux_theme_v2';
const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // r=52 dans le SVG de compte à rebours
const DISPLAY_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Lu -> Di

const PAGE_TITLES = {
  maison: ['Ma Maison', '6 VELUX & 4 Volets roulants'],
  volet: ['Contrôle fin', 'Position précise et fenêtre'],
  horaires: ['Horaires & Soleil', 'Réglage commun ou par pièce'],
  appairage: ['Appairage Zigbee', 'Assistant télécommande CalypsOne'],
  reglages: ['Réglages', 'ESP32-C6, VELUX ACTIVE et soleil'],
};

const STATE_LABELS = {
  open: { text: 'Ouvert', cls: 'state-open' },
  closed: { text: 'Fermé', cls: 'state-closed' },
  partial: { text: 'Partiel', cls: '' },
  opening: { text: 'Ouverture…', cls: 'state-moving' },
  closing: { text: 'Fermeture…', cls: 'state-moving' },
  stopped: { text: 'Arrêté', cls: '' },
};

const api = new VoletApi();
const home = new HomeManager(api);

const state = {
  activeTab: 'maison',
  homeScope: 'all',
  online: true,
  status: null,
  config: {
    city: 'Lausanne',
    latitude: 46.5197,
    longitude: 6.5660,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
    zigbeeMode: 'window_covering',
    invertDirection: false,
    travelTimeSec: 25,
    hostname: 'volet',
  },
  vacationMode: false,
  schedules: [],
  logs: [],
  isSliderDragging: false,
  selectedPairDuration: 120,
  pairTotalDuration: 120,
  wasPermitJoin: false,
  editingRule: null,
  confirmCallback: null,
  deferredInstallPrompt: null,
  chronoTimer: null,
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

// ============================================================================
// Utilitaires généraux
// ============================================================================
function vibrate(ms = 12) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignorer si non supporté
  }
}

function showToast(message, type = 'info', durationMs = 3400) {
  const container = $('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const span = document.createElement('span');
  span.textContent = message;
  toast.appendChild(span);
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-8px)';
    toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, durationMs);
}

function formatDayLength(min) {
  if (!Number.isFinite(min) || min <= 0) return '--h --m';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function formatUptime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

function formatOffset(offsetMin) {
  const n = Number(offsetMin) || 0;
  if (n === 0) return '0 min (exact)';
  const sign = n > 0 ? '+' : '-';
  const abs = Math.abs(n);
  if (abs >= 60) {
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return m === 0 ? `${sign}${h}h (${sign}${abs} min)` : `${sign}${h}h${String(m).padStart(2, '0')} (${sign}${abs} min)`;
  }
  return `${sign}${abs} min`;
}

function formatOffsetShort(offsetMin) {
  const n = Number(offsetMin) || 0;
  if (n === 0) return '';
  return n > 0 ? ` +${n}m` : ` ${n}m`;
}

function getActionLabel(action, position) {
  if (action === 'open') return 'Ouvrir (100%)';
  if (action === 'close') return 'Fermer (0%)';
  return `Position ${Math.round(Number(position) || 0)}%`;
}

function getCurrentLatLon() {
  const lat = Number(state.status?.solar?.latitude ?? state.config.latitude) || 46.5197;
  const lon = Number(state.status?.solar?.longitude ?? state.config.longitude) || 6.5660;
  return { lat, lon };
}

function getCurrentCityName() {
  return state.status?.solar?.city || state.config.city || 'Lausanne';
}

function setRangeFill(inputEl) {
  if (!inputEl) return;
  const min = Number(inputEl.min ?? 0);
  const max = Number(inputEl.max ?? 100);
  const val = Number(inputEl.value ?? 0);
  const pct = max === min ? 0 : ((val - min) / (max - min)) * 100;
  inputEl.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct))}%`);
}

// ============================================================================
// Thème Sombre / Clair & PWA Install
// ============================================================================
function applyTheme(theme) {
  const resolved = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', resolved);
  const metaTheme = $('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'light' ? '#F4F1EA' : '#121110');
  }
  $('btn-theme-dark')?.classList.toggle('active', resolved === 'dark');
  $('btn-theme-light')?.classList.toggle('active', resolved === 'light');
  try {
    localStorage.setItem(THEME_KEY, resolved);
  } catch {
    // Ignorer
  }
}

function initTheme() {
  let saved = 'light';
  try {
    saved = localStorage.getItem(THEME_KEY) || 'light';
  } catch {
    saved = 'light';
  }
  applyTheme(saved);
}

function registerServiceWorker() {
  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' || window.location.protocol === 'http:')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Silencieux en environnement local sans SW
    });
  }
}

// ============================================================================
// Navigation Onglets
// ============================================================================
function switchTab(tabId) {
  if (!PAGE_TITLES[tabId]) return;
  state.activeTab = tabId;

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const [title, sub] = PAGE_TITLES[tabId];
  $('page-title').textContent = title;
  $('topbar-subtitle').textContent = sub;

  if (window.location.hash !== `#${tabId}`) {
    history.replaceState(null, '', `#${tabId}`);
  }

  if (tabId === 'maison') {
    renderMaisonTab();
  } else if (tabId === 'volet') {
    renderVoletTab();
  } else if (tabId === 'horaires') {
    renderSchedulesTab();
  } else if (tabId === 'reglages') {
    syncVeluxForm();
    refreshVeluxBridgeUI({ quiet: true });
    refreshLogs();
  } else if (tabId === 'appairage') {
    renderPairingTab();
  }
}

// ============================================================================
// Rendu Visuel du Volet & Ciel Dynamique
// ============================================================================
function initShutterSlats() {
  const container = $('shutter-slats');
  if (!container || container.childElementCount > 0) return;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 20; i++) {
    const slat = document.createElement('div');
    slat.className = 'shutter-slat';
    frag.appendChild(slat);
  }
  container.appendChild(frag);
}

function updateSkyBackdrop(sunTimes) {
  const stage = $('window-stage');
  if (!stage || !sunTimes) return;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const { sunriseMin, sunsetMin } = sunTimes;

  let sky = 'day';
  if (nowMin < sunriseMin - 45 || nowMin > sunsetMin + 45) {
    sky = 'night';
  } else if (nowMin >= sunriseMin - 45 && nowMin <= sunriseMin + 40) {
    sky = 'dawn';
  } else if (nowMin >= sunsetMin - 45 && nowMin <= sunsetMin + 45) {
    sky = 'sunset';
  }
  stage.setAttribute('data-sky', sky);

  // Positionner le point solaire sur l'arc doré (Courbe quadratique M 22 62 Q 110 -8 198 62)
  const dot = $('sun-arc-dot');
  const halo = $('sun-arc-halo');
  if (dot && halo && sunsetMin > sunriseMin) {
    const rawT = (nowMin - sunriseMin) / (sunsetMin - sunriseMin);
    const t = Math.max(0, Math.min(1, rawT));
    const x = (1 - t) * (1 - t) * 22 + 2 * (1 - t) * t * 110 + t * t * 198;
    const y = (1 - t) * (1 - t) * 62 + 2 * (1 - t) * t * (-8) + t * t * 62;
    dot.setAttribute('cx', x.toFixed(1));
    dot.setAttribute('cy', y.toFixed(1));
    halo.setAttribute('cx', x.toFixed(1));
    halo.setAttribute('cy', y.toFixed(1));
    const isNight = rawT < 0 || rawT > 1;
    dot.style.opacity = isNight ? '0.35' : '1';
    halo.style.opacity = isNight ? '0.15' : '1';
  }
}

function initDirectWindowDrag() {
  const glass = $('window-glass-interactive');
  const track = $('shutter-track');
  if (!glass || !track) return;

  let dragging = false;
  let lastPos = 100;

  const computePosFromEvent = (e) => {
    const rect = track.getBoundingClientRect();
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const closedPct = (y / Math.max(1, rect.height)) * 100;
    return Math.max(0, Math.min(100, Math.round(100 - closedPct)));
  };

  glass.addEventListener('pointerdown', (e) => {
    dragging = true;
    state.isSliderDragging = true;
    glass.setPointerCapture?.(e.pointerId);
    lastPos = computePosFromEvent(e);
    renderShutterPosition(lastPos, { fromDrag: true });
    const slider = $('position-slider');
    if (slider) {
      slider.value = String(lastPos);
      setRangeFill(slider);
    }
  });

  glass.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    lastPos = computePosFromEvent(e);
    renderShutterPosition(lastPos, { fromDrag: true });
    const slider = $('position-slider');
    if (slider) {
      slider.value = String(lastPos);
      setRangeFill(slider);
    }
  });

  const endDrag = async () => {
    if (!dragging) return;
    dragging = false;
    state.isSliderDragging = false;
    renderShutterPosition(lastPos, { fromDrag: false });
    vibrate(14);
    await sendControl('position', lastPos);
  };

  glass.addEventListener('pointerup', endDrag);
  glass.addEventListener('pointercancel', endDrag);
}

function renderShutterPosition(position, { fromDrag = false } = {}) {
  const pos = Math.max(0, Math.min(100, Math.round(Number(position) || 0)));
  const closedPct = 100 - pos;

  const curtain = $('shutter-curtain');
  if (curtain) {
    curtain.classList.toggle('is-dragging', fromDrag);
    curtain.style.setProperty('--closed-pct', `${closedPct}%`);
  }

  $('shutter-position-text').textContent = String(pos);
  $('slider-value-label').textContent = `${pos}%`;

  const slider = $('position-slider');
  if (slider && !fromDrag) {
    slider.value = String(pos);
    setRangeFill(slider);
  }

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.pos) === pos);
  });
}

function renderConnectionIndicators() {
  const conn = api.getConnection();
  const badge = $('conn-badge');
  const badgeText = $('conn-badge-text');
  const sideDot = $('sidebar-conn-dot');
  const sideLabel = $('sidebar-conn-label');
  const sideHost = $('sidebar-host-label');

  badge.classList.remove('is-sim', 'is-online', 'is-offline');
  sideDot?.classList.remove('is-sim', 'is-online', 'is-offline');

  if (conn.simulationMode) {
    badge.classList.add('is-sim');
    sideDot?.classList.add('is-sim');
    badgeText.textContent = 'Simulation';
    if (sideLabel) sideLabel.textContent = 'Mode Simulation';
    if (sideHost) sideHost.textContent = 'Simulateur local actif';
  } else if (state.online) {
    badge.classList.add('is-online');
    sideDot?.classList.add('is-online');
    badgeText.textContent = 'ESP32 Connecté';
    if (sideLabel) sideLabel.textContent = 'ESP32-C6 Connecté';
    if (sideHost) sideHost.textContent = conn.host.replace(/^https?:\/\//, '');
  } else {
    badge.classList.add('is-offline');
    sideDot?.classList.add('is-offline');
    badgeText.textContent = 'Hors ligne';
    if (sideLabel) sideLabel.textContent = 'ESP32 Hors ligne';
    if (sideHost) sideHost.textContent = conn.host.replace(/^https?:\/\//, '');
  }
}

// ============================================================================
// Onglet 0 : Ma Maison (Liste des pièces, Global vs Individuel, VELUX & Volets)
// ============================================================================
function renderMaisonTab() {
  const sum = home.getSummary();
  const summaryEl = $('home-summary-line');
  if (summaryEl) {
    summaryEl.textContent =
      `${sum.total} équipements (${sum.roomsCount} pièces) · ${sum.veluxCount} VELUX dont ${sum.openingCount} ouvrants · ${sum.shutterCount} volets · ${sum.openCount} ouverts`;
  }

  // Mettre à jour les compteurs sur les chips de portée
  const scopeChips = document.querySelectorAll('#home-scope-chips [data-home-scope]');
  scopeChips.forEach((btn) => {
    const sc = btn.dataset.homeScope;
    btn.classList.toggle('active', sc === state.homeScope);
    if (sc === 'all') btn.textContent = `Toute la maison (${sum.total})`;
    else if (sc === 'velux') btn.textContent = `Tous les VELUX (${sum.veluxCount})`;
    else if (sc === 'velux_windows') btn.textContent = `Fenêtres VELUX (${sum.openingCount})`;
    else if (sc === 'shutters') btn.textContent = `Volets roulants (${sum.shutterCount})`;
  });

  // Mode horaire commun vs individuel
  const devices = home.getDevices();
  const allShared = devices.every((d) => d.scheduleMode !== 'custom');
  $('btn-sched-mode-shared')?.classList.toggle('active', allShared);
  $('btn-sched-mode-custom')?.classList.toggle('active', !allShared);
  const modeDesc = $('home-schedule-mode-desc');
  if (modeDesc) {
    modeDesc.textContent = allShared
      ? 'Tous les volets et VELUX suivent le même planning horaire commun.'
      : 'Chaque pièce ou équipement peut avoir son propre horaire personnalisé.';
  }

  const roomsWrap = $('rooms-list');
  if (!roomsWrap) return;
  roomsWrap.innerHTML = '';

  const groups = home.getRoomsGrouped();
  for (const grp of groups) {
    const sec = document.createElement('section');
    sec.className = 'room-group';

    const header = document.createElement('div');
    header.className = 'room-header';
    header.innerHTML = `
      <div class="room-header-left">
        <h3 class="room-title"></h3>
        <span class="room-count">${grp.devices.length} équip. · moy. ${grp.avgPosition}%</span>
      </div>
      <div class="room-quick-btns">
        <button class="chip-btn chip-sm btn-room-open" type="button">Ouvrir pièce</button>
        <button class="chip-btn chip-sm btn-room-close" type="button">Fermer pièce</button>
      </div>
    `;
    header.querySelector('.room-title').textContent = grp.room;
    header.querySelector('.btn-room-open').addEventListener('click', async () => {
      vibrate(14);
      await home.controlGroup(`room:${grp.room}`, 'open');
      showToast(`Ouverture : ${grp.room}`, 'info', 2000);
    });
    header.querySelector('.btn-room-close').addEventListener('click', async () => {
      vibrate(14);
      await home.controlGroup(`room:${grp.room}`, 'close');
      showToast(`Fermeture : ${grp.room}`, 'info', 2000);
    });
    sec.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'room-devices-grid';

    for (const dev of grp.devices) {
      const card = document.createElement('article');
      card.className = 'device-card';

      const isVelux = dev.protocol === 'velux_active';
      const isOpenProf = dev.protocol === 'openprofalux';
      const protoCls = isVelux ? 'is-velux' : isOpenProf ? 'is-openprofalux' : 'is-esp32';
      const protoTxt = isVelux ? 'VELUX ACTIVE' : isOpenProf ? 'OpenProfalux 868' : (dev.brand || 'Profalux Zigbee');
      const modeBadge = dev.scheduleMode === 'custom'
        ? '<span class="proto-badge is-custom">Réglage perso</span>'
        : '<span class="proto-badge">Commun</span>';
      const winBadge = dev.hasWindow ? '<span class="proto-badge is-velux">Fenêtre ouvrante</span>' : '';

      card.innerHTML = `
        <div class="device-card-top">
          <div class="device-title-wrap">
            <button type="button" class="device-name-btn" title="Ouvrir le contrôle précis"></button>
            <div class="device-badges">
              <span class="proto-badge ${protoCls}">${protoTxt}</span>
              ${winBadge}
              ${modeBadge}
            </div>
          </div>
          <div class="device-pct-col">
            <span class="device-pct">${Math.round(dev.position)}%</span>
            <button type="button" class="icon-btn btn-edit-dev" title="Renommer / configurer" aria-label="Modifier">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
        </div>
        <div class="mini-shutter-bar">
          <div class="mini-shutter-fill" style="width:${Math.round(dev.position)}%"></div>
        </div>
        <div class="device-controls-row">
          <button type="button" class="dev-act-btn btn-dev-open">Ouvrir</button>
          <button type="button" class="dev-act-btn btn-dev-stop">Stop</button>
          <button type="button" class="dev-act-btn btn-dev-close">Fermer</button>
        </div>
        ${dev.hasWindow ? `
          <div class="device-window-sub">
            <div class="device-window-head">
              <span>Fenêtre de toit (air)</span>
              <strong>${dev.windowPosition <= 0 ? 'Fermée' : `Ouverte ${Math.round(dev.windowPosition)}%`}</strong>
            </div>
            <div class="device-controls-row">
              <button type="button" class="dev-act-btn btn-win-close">Fermer</button>
              <button type="button" class="dev-act-btn btn-win-vent">Aérer 25%</button>
              <button type="button" class="dev-act-btn btn-win-open">Ouvrir</button>
            </div>
          </div>
        ` : ''}
      `;

      card.querySelector('.device-name-btn').textContent = dev.name;
      card.querySelector('.device-name-btn').addEventListener('click', () => {
        home.selectDevice(dev.id);
        switchTab('volet');
      });
      card.querySelector('.btn-edit-dev').addEventListener('click', () => openDeviceModal(dev));

      const runDevAction = async (act, val = null, ch = 'shutter') => {
        vibrate(12);
        try {
          await home.controlDevice(dev.id, act, val, { channel: ch });
          const label = act === 'open' ? 'Ouverture' : act === 'close' ? 'Fermeture' : act === 'stop' ? 'Arrêt' : `Position ${val}%`;
          showToast(`${label} → ${dev.name}`, 'success', 2000);
        } catch (err) {
          showToast(err?.message || `Erreur commande ${dev.name}`, 'error', 4000);
        }
      };

      card.querySelector('.btn-dev-open').addEventListener('click', () => runDevAction('open'));
      card.querySelector('.btn-dev-stop').addEventListener('click', () => runDevAction('stop'));
      card.querySelector('.btn-dev-close').addEventListener('click', () => runDevAction('close'));

      if (dev.hasWindow) {
        card.querySelector('.btn-win-close').addEventListener('click', () => runDevAction('close', 0, 'window'));
        card.querySelector('.btn-win-vent').addEventListener('click', () => runDevAction('position', 25, 'window'));
        card.querySelector('.btn-win-open').addEventListener('click', () => runDevAction('open', 100, 'window'));
      }

      grid.appendChild(card);
    }

    sec.appendChild(grid);
    roomsWrap.appendChild(sec);
  }

  renderClimateSection();
}

function renderClimateSection() {
  const heatGrid = $('climate-heaters-grid');
  const waterGrid = $('climate-water-grid');
  if (!heatGrid || !waterGrid) return;
  const climate = home.getClimateState();

  heatGrid.innerHTML = '';
  for (const h of climate.heaters) {
    const card = document.createElement('div');
    card.className = 'device-card';
    const addrTag = h.addr ? `NodOn ${h.addr}` : 'Adresse Zigbee à régler';
    card.innerHTML = `
      <div class="device-card-top">
        <div class="device-title-wrap">
          <div class="device-name-btn" style="cursor:default;">${h.name}</div>
          <div class="device-badges">
            <span class="proto-badge is-esp32">${addrTag}</span>
            <span class="proto-badge">${h.room}</span>
          </div>
        </div>
        <button type="button" class="icon-btn" title="Configurer adresse Zigbee NodOn" data-edit-heater="${h.id}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
        ${PILOT_WIRE_MODES.map((m) => `
          <button class="chip-btn chip-sm ${h.mode === m.id ? 'active' : ''}" type="button"
            data-heater-id="${h.id}" data-heater-mode="${m.id}">${m.label}</button>
        `).join('')}
      </div>
    `;
    heatGrid.appendChild(card);
  }

  waterGrid.innerHTML = '';
  for (const w of climate.waterHeaters) {
    const card = document.createElement('div');
    card.className = 'device-card';
    card.innerHTML = `
      <div class="device-card-top">
        <div class="device-title-wrap">
          <div class="device-name-btn" style="cursor:default;">${w.name}</div>
          <div class="device-badges">
            <span class="proto-badge is-velux">Shelly Wi-Fi</span>
            <span class="proto-badge">${w.host || 'IP à régler'}</span>
          </div>
        </div>
        <div class="device-pct-col">
          <span class="device-pct" style="font-size:0.9rem;color:${w.on ? '#16a34a' : '#64748b'};">${w.on ? 'ACTIF' : 'COUPÉ'}</span>
          <button type="button" class="icon-btn" title="Configurer IP Shelly" data-edit-wh="${w.id}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      </div>
      <div class="device-controls-row" style="margin-top:8px;">
        <button type="button" class="dev-act-btn ${w.on ? 'active' : ''}" data-wh-id="${w.id}" data-wh-on="true">Allumer (ON)</button>
        <button type="button" class="dev-act-btn ${!w.on ? 'active' : ''}" data-wh-id="${w.id}" data-wh-on="false">Couper (OFF)</button>
      </div>
    `;
    waterGrid.appendChild(card);
  }
}

function openDeviceModal(dev = null) {
  const isEdit = Boolean(dev);
  $('device-modal-title').textContent = isEdit ? "Modifier l'équipement" : 'Ajouter un volet ou VELUX';
  $('dev-id').value = isEdit ? dev.id : '';
  $('dev-name').value = isEdit ? dev.name : '';
  $('dev-room').value = isEdit ? dev.room : '';
  $('dev-protocol').value = isEdit ? dev.protocol : 'velux_active';
  $('dev-sched-mode').value = isEdit ? (dev.scheduleMode || 'shared') : 'shared';
  $('dev-has-window').checked = isEdit ? Boolean(dev.hasWindow) : false;
  $('dev-host').value = isEdit ? (dev.host || '') : '';
  if ($('dev-openprofalux-id')) $('dev-openprofalux-id').value = isEdit ? (dev.openProfaluxId || '') : '';
  $('btn-delete-device-modal').classList.toggle('hidden', !isEdit || home.getDevices().length <= 1);
  updateDeviceModalVisibility();
  $('device-modal').classList.remove('hidden');
}

function updateDeviceModalVisibility() {
  const proto = $('dev-protocol').value;
  $('dev-window-toggle-row').classList.toggle('hidden', proto !== 'velux_active');
  $('dev-openprofalux-group')?.classList.toggle('hidden', proto !== 'openprofalux');
  $('dev-host-group').classList.toggle('hidden', proto === 'velux_active');
}

function closeDeviceModal() {
  $('device-modal').classList.add('hidden');
}

function syncVeluxForm() {
  const v = home.getVeluxConfig();
  $('btn-velux-sim')?.classList.toggle('active', Boolean(v.simulationMode));
  $('btn-velux-real')?.classList.toggle('active', !v.simulationMode);
  if ($('input-velux-pc-bridge')) $('input-velux-pc-bridge').value = v.pcBridgeUrl || 'http://192.168.1.100:8765';
  if ($('input-auto-export-home')) $('input-auto-export-home').checked = home.isAutoExportEnabled();

  const op = home.getOpenProfaluxConfig();
  $('btn-openprofalux-sim')?.classList.toggle('active', Boolean(op.simulationMode));
  $('btn-openprofalux-real')?.classList.toggle('active', !op.simulationMode);
  if ($('input-openprofalux-host')) $('input-openprofalux-host').value = op.host || 'http://openprofalux.local';
}

async function refreshVeluxBridgeUI({ quiet = false } = {}) {
  const titleEl = $('velux-gw-title');
  const subEl = $('velux-gw-sub');
  const listEl = $('velux-detected-list');
  const actionsEl = $('velux-paired-actions');
  if (!titleEl || !subEl) return;

  if (!quiet) {
    titleEl.textContent = 'Scan Wi-Fi en cours…';
    subEl.textContent = 'Recherche de la passerelle VELUX Gateway (_hap._tcp)…';
  }

  const st = await home.getVeluxBridgeStatus();
  if (!st || !st.ok) {
    titleEl.textContent = 'Pont VELUX local non détecté';
    subEl.textContent = st?.error || 'Ouvre l’appli depuis le PC (localhost:8765 ou VoletProfalux.exe).';
    return;
  }

  if (st.paired) {
    titleEl.textContent = st.online
      ? `VELUX Gateway connectée (${st.gateway?.ip || 'Wi-Fi'})`
      : `VELUX Gateway appairée (hors ligne)`;
    const count = (st.accessories || []).length;
    subEl.textContent = st.online
      ? `${count} élément(s) VELUX réels détectés et prêts à piloter !`
      : (st.error || 'Vérifie que la passerelle VELUX est branchée sur le Wi-Fi.');
    actionsEl?.classList.remove('hidden');

    if (listEl && count > 0) {
      home.mapRealVeluxAccessories(st.accessories);
      listEl.classList.remove('hidden');
      listEl.innerHTML = st.accessories
        .map((a) => `<div class="velux-acc-row"><span>${a.kind === 'window' ? 'Fenêtre' : 'Store/Volet'} · <strong>${a.name}</strong></span><span>${Math.round(a.position)}%</span></div>`)
        .join('');
    }
  } else if (st.gateway) {
    actionsEl?.classList.add('hidden');
    listEl?.classList.add('hidden');
    if (st.gateway.pairedElsewhere) {
      titleEl.textContent = `Passerelle trouvée (${st.gateway.ip}) — liée à Apple Maison`;
      subEl.textContent = 'Supprime d’abord le pont VELUX Gateway dans l’appli Apple Maison, puis clique sur Scanner et entre les 8 chiffres.';
    } else {
      titleEl.textContent = `Passerelle prête à appairer (${st.gateway.ip}:${st.gateway.port})`;
      subEl.textContent = 'Entre le code HomeKit à 8 chiffres imprimé sous la boîte blanche VELUX ACTIVE puis clique sur Appairer !';
    }
  } else {
    actionsEl?.classList.add('hidden');
    listEl?.classList.add('hidden');
    titleEl.textContent = 'Aucune passerelle VELUX trouvée';
    subEl.textContent = 'Vérifie que ton PC est sur le même Wi-Fi que la boîte blanche VELUX ACTIVE.';
  }
}

function populateRuleTargetSelect(selectedTarget = 'all') {
  const sel = $('rule-target');
  if (!sel) return;
  sel.innerHTML = '';

  const grpGlobal = document.createElement('optgroup');
  grpGlobal.label = 'Réglage commun (groupes)';
  for (const t of SCHEDULE_TARGETS) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    grpGlobal.appendChild(opt);
  }
  sel.appendChild(grpGlobal);

  const grpRooms = document.createElement('optgroup');
  grpRooms.label = 'Par pièce';
  for (const r of home.getRoomsGrouped()) {
    const opt = document.createElement('option');
    opt.value = `room:${r.room}`;
    opt.textContent = `Pièce : ${r.room} (${r.devices.length})`;
    grpRooms.appendChild(opt);
  }
  sel.appendChild(grpRooms);

  const grpIndiv = document.createElement('optgroup');
  grpIndiv.label = 'Par équipement individuel';
  for (const d of home.getDevices()) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.name} (${d.room})`;
    grpIndiv.appendChild(opt);
  }
  sel.appendChild(grpIndiv);

  sel.value = selectedTarget || 'all';
  if (!sel.value) sel.value = 'all';
}

function renderVoletTab() {
  const st = state.status;
  const selected = home.getSelectedDevice();
  const { lat, lon } = getCurrentLatLon();
  const todaySun = computeSunTimes(new Date(), lat, lon);

  // Barre de sélection rapide d'équipement
  const switcher = $('volet-device-switcher');
  if (switcher) {
    switcher.innerHTML = '';
    for (const dev of home.getDevices()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dev-pill${selected && dev.id === selected.id ? ' active' : ''}`;
      btn.innerHTML = `<span></span><span class="dev-pill-pct">${Math.round(dev.position)}%</span>`;
      btn.firstElementChild.textContent = dev.name;
      btn.addEventListener('click', () => {
        home.selectDevice(dev.id);
        renderVoletTab();
      });
      switcher.appendChild(btn);
    }
  }

  updateSkyBackdrop(todaySun);

  const activePos = selected
    ? (selected.id === 'shutter_1' && st ? st.position : selected.position)
    : (st?.position ?? 100);
  const activeMoving = selected
    ? (selected.id === 'shutter_1' && st ? st.moving : selected.moving)
    : Boolean(st?.moving);
  const activeTarget = selected
    ? (selected.id === 'shutter_1' && st ? st.targetPosition : selected.targetPosition)
    : st?.targetPosition;

  if (!state.isSliderDragging) {
    renderShutterPosition(activePos);
  }

  // Bloc fenêtre de toit ouvrante pour les 2 VELUX ouvrants
  const winBox = $('volet-velux-window-box');
  if (winBox) {
    const showWin = Boolean(selected && selected.hasWindow);
    winBox.classList.toggle('hidden', !showWin);
    if (showWin) {
      const wp = Math.round(selected.windowPosition || 0);
      $('volet-window-value').textContent = wp <= 0 ? 'Fermée (0%)' : `Ouverte (${wp}%)`;
    }
  }

  // État du volet
  const stateChip = $('shutter-state-badge');
  const targetHint = $('shutter-target-hint');
  const derivedState = activeMoving
    ? (activeTarget > activePos ? 'opening' : 'closing')
    : activePos >= 98 ? 'open' : activePos <= 2 ? 'closed' : 'partial';
  const info = STATE_LABELS[selected?.id === 'shutter_1' && st ? st.state : derivedState] || STATE_LABELS.partial;
  stateChip.textContent = info.text;
  stateChip.className = `state-chip ${info.cls}`.trim();

  if (activeMoving && typeof activeTarget === 'number') {
    targetHint.textContent = `→ ${Math.round(activeTarget)}%`;
    targetHint.classList.remove('hidden');
  } else {
    targetHint.classList.add('hidden');
  }

  if (st) {
    // Badge protocole / Zigbee
    const zbDot = $('volet-zigbee-dot');
    const zbTxt = $('volet-zigbee-text');
    if (selected && selected.protocol === 'velux_active') {
      zbDot.className = 'meta-dot is-online';
      zbTxt.textContent = `VELUX ACTIVE · ${selected.room}`;
    } else if (selected && selected.protocol === 'openprofalux') {
      const opSim = home.getOpenProfaluxConfig().simulationMode;
      zbDot.className = `meta-dot ${opSim ? 'is-sim' : 'is-online'}`;
      zbTxt.textContent = `OpenProfalux 868 MHz${opSim ? ' (Simu)' : ''} · ${selected.room}`;
    } else {
      zbDot.className = `meta-dot ${st.zigbeePaired ? 'is-online' : 'is-offline'}`;
      zbTxt.textContent = st.zigbeePaired ? `Zigbee appairé · ${selected?.room || ''}` : 'Zigbee non appairé';
    }

    // Horloge
    $('shutter-clock-text').textContent = (st.time || '').slice(0, 5) || formatMinutes(new Date().getHours() * 60 + new Date().getMinutes());
    const ccBadge = $('cc1101-status-badge');
    if (ccBadge && typeof st.cc1101Detected === 'boolean') {
      ccBadge.textContent = st.cc1101Detected ? 'CC1101 : détecté ✓' : 'CC1101 : non branché';
    }
  }

  // Bannière vacances
  const vacOn = Boolean(state.vacationMode || st?.vacationMode);
  $('volet-vacation-banner')?.classList.toggle('hidden', !vacOn);

  // Carte soleil du jour
  $('solar-city-label').textContent = getCurrentCityName();
  $('solar-sunrise').textContent = st?.solar?.sunrise || todaySun.sunrise;
  $('solar-sunset').textContent = st?.solar?.sunset || todaySun.sunset;
  $('solar-daylength').textContent = `Durée du jour : ${formatDayLength(todaySun.dayLengthMin)}`;

  // Carte prochaine programmation
  const nextEvt = getNextScheduledEvent(state.schedules, vacOn, new Date(), lat, lon);
  if (vacOn) {
    $('next-schedule-time').textContent = 'Pause';
    $('next-schedule-name').textContent = 'Mode Vacances actif';
    $('next-schedule-action').textContent = 'Horaires suspendus';
  } else if (nextEvt) {
    $('next-schedule-time').textContent = nextEvt.timeStr;
    $('next-schedule-name').textContent = nextEvt.rule.name;
    $('next-schedule-action').textContent = `${nextEvt.dayLabel} · ${getActionLabel(nextEvt.rule.action, nextEvt.rule.position)}`;
  } else if (st?.nextSchedule) {
    $('next-schedule-time').textContent = st.nextSchedule.time;
    $('next-schedule-name').textContent = st.nextSchedule.name;
    $('next-schedule-action').textContent = getActionLabel(st.nextSchedule.action, 50);
  } else {
    $('next-schedule-time').textContent = '--:--';
    $('next-schedule-name').textContent = 'Aucune règle active';
    $('next-schedule-action').textContent = 'Appuyez pour programmer';
  }
}

// ============================================================================
// Onglet 2 : Horaires & Éphémérides 7 jours
// ============================================================================
function renderSchedulesTab() {
  const { lat, lon } = getCurrentLatLon();
  const todaySun = computeSunTimes(new Date(), lat, lon);

  // Mode Vacances
  const vacToggle = $('toggle-vacation');
  if (vacToggle) vacToggle.checked = Boolean(state.vacationMode);
  $('vacation-card')?.classList.toggle('is-active', Boolean(state.vacationMode));

  // Bandeau prochaine exécution
  const nextEvt = getNextScheduledEvent(state.schedules, state.vacationMode, new Date(), lat, lon);
  const nextText = $('schedules-next-text');
  if (state.vacationMode) {
    nextText.textContent = 'Mode Vacances actif — aucune exécution automatique prévue.';
  } else if (nextEvt) {
    nextText.textContent = `Prochaine action : ${nextEvt.dayLabel} à ${nextEvt.timeStr} — ${nextEvt.rule.name} (${getActionLabel(nextEvt.rule.action, nextEvt.rule.position)})`;
  } else {
    nextText.textContent = 'Aucune règle active programmée.';
  }

  // Liste des règles
  const listEl = $('schedules-list');
  const emptyEl = $('schedules-empty');
  listEl.innerHTML = '';

  if (!state.schedules.length) {
    emptyEl.classList.remove('hidden');
  } else {
    emptyEl.classList.add('hidden');
    for (const rule of state.schedules) {
      const evaluated = evaluateRuleTime(rule, todaySun);
      const card = document.createElement('article');
      card.className = `card glass rule-card${rule.enabled ? '' : ' is-disabled'}`;

      const actionTagClass = rule.action === 'open' ? 'tag-open' : rule.action === 'close' ? 'tag-close' : '';
      const actionShort = rule.action === 'open' ? 'Ouvrir' : rule.action === 'close' ? 'Fermer' : `Position ${rule.position ?? 50}%`;

      let triggerTag = 'Heure fixe';
      let triggerClass = '';
      if (rule.trigger === 'sunrise') {
        triggerTag = `Lever${formatOffsetShort(rule.offsetMin)}`;
        triggerClass = 'tag-solar';
      } else if (rule.trigger === 'sunset') {
        triggerTag = `Coucher${formatOffsetShort(rule.offsetMin)}`;
        triggerClass = 'tag-solar';
      }

      const daysHtml = DISPLAY_DAY_ORDER.map((d) => {
        const active = Array.isArray(rule.days) && rule.days.includes(d);
        return `<span class="day-pill${active ? ' active' : ''}">${DAYS_FR[d]}</span>`;
      }).join('');

      const clampedHtml = evaluated.clamped ? '<span class="tag tag-solar">borné</span>' : '';
      const targetLabel = home.getTargetLabel(rule.target || 'all');

      card.innerHTML = `
        <div class="rule-main">
          <div class="rule-top">
            <span class="rule-time">${evaluated.timeStr}</span>
            <div class="rule-badges">
              <span class="tag ${actionTagClass}">${actionShort}</span>
              <span class="tag ${triggerClass}">${triggerTag}</span>
              <span class="tag">${targetLabel}</span>
              ${clampedHtml}
            </div>
          </div>
          <div class="rule-name"></div>
          <div class="rule-days">${daysHtml}</div>
        </div>
        <div class="rule-actions">
          <label class="switch" aria-label="Activer ou désactiver la règle">
            <input type="checkbox" class="rule-toggle-input" ${rule.enabled ? 'checked' : ''}>
            <span class="switch-slider"></span>
          </label>
          <button class="icon-btn btn-edit-rule" type="button" title="Modifier" aria-label="Modifier la règle">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button class="icon-btn btn-del-rule" type="button" title="Supprimer" aria-label="Supprimer la règle">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-1 0v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      `;

      card.querySelector('.rule-name').textContent = rule.name || 'Programmation';

      card.querySelector('.rule-toggle-input').addEventListener('change', async (e) => {
        const updated = state.schedules.map((r) =>
          r.id === rule.id ? { ...r, enabled: e.target.checked } : r
        );
        await persistSchedules(state.vacationMode, updated, e.target.checked ? 'Règle activée' : 'Règle mise en pause');
      });

      card.querySelector('.btn-edit-rule').addEventListener('click', () => {
        openScheduleModal(rule);
      });

      card.querySelector('.btn-del-rule').addEventListener('click', () => {
        openConfirmModal(
          'Supprimer la règle',
          `Voulez-vous supprimer définitivement « ${rule.name} » ?`,
          async () => {
            const updated = state.schedules.filter((r) => r.id !== rule.id);
            await persistSchedules(state.vacationMode, updated, 'Règle supprimée');
          }
        );
      });

      listEl.appendChild(card);
    }
  }

  // Prévisions solaires 7 jours
  $('forecast-city-badge').textContent = getCurrentCityName();
  const forecast = getSevenDayForecast(lat, lon);
  const grid = $('solar-forecast-grid');
  grid.innerHTML = '';
  forecast.forEach((day, idx) => {
    const el = document.createElement('div');
    el.className = `forecast-day${idx === 0 ? ' is-today' : ''}`;
    el.innerHTML = `
      <div>
        <div class="forecast-day-name">${day.dayLabel}</div>
        <div class="forecast-day-date">${day.dateLabel}</div>
      </div>
      <div class="forecast-sun-row"><span>Lever</span><strong>${day.sunrise}</strong></div>
      <div class="forecast-sun-row"><span>Coucher</span><strong>${day.sunset}</strong></div>
    `;
    grid.appendChild(el);
  });
}

async function persistSchedules(vacationMode, schedules, successMessage) {
  try {
    await api.saveSchedules({ vacationMode, schedules });
    state.vacationMode = vacationMode;
    state.schedules = schedules;
    renderSchedulesTab();
    renderVoletTab();
    if (successMessage) showToast(successMessage, 'success');
  } catch (err) {
    showToast(err.message || 'Impossible de sauvegarder les horaires', 'error');
    renderSchedulesTab();
  }
}

// ============================================================================
// Modal Édition / Ajout d'Horaire
// ============================================================================
function getDraftRuleFromModal() {
  const activeActionBtn = document.querySelector('#rule-action-group .pill-radio.active');
  const activeTriggerBtn = document.querySelector('#rule-trigger-group .pill-radio.active');
  const action = activeActionBtn?.dataset.action || 'open';
  const trigger = activeTriggerBtn?.dataset.trigger || 'fixed';

  const timeVal = $('rule-time').value || '07:30';
  const [hStr, mStr] = timeVal.split(':');
  const hour = Number(hStr) || 0;
  const minute = Number(mStr) || 0;
  const position = action === 'open' ? 100 : action === 'close' ? 0 : Number($('rule-position').value) || 50;
  const offsetMin = trigger === 'fixed' ? 0 : Number($('rule-offset').value) || 0;
  const minTime = trigger === 'fixed' ? '' : ($('rule-min-time').value || '');
  const maxTime = trigger === 'fixed' ? '' : ($('rule-max-time').value || '');

  const days = [];
  document.querySelectorAll('#rule-days-selector .day-btn.active').forEach((btn) => {
    days.push(Number(btn.dataset.day));
  });

  return {
    id: $('rule-id').value || createEmptyRule().id,
    name: $('rule-name').value.trim(),
    target: $('rule-target')?.value || 'all',
    enabled: state.editingRule ? Boolean(state.editingRule.enabled) : true,
    action,
    position,
    trigger,
    hour,
    minute,
    offsetMin,
    minTime,
    maxTime,
    days,
  };
}

function updateModalDynamicFields() {
  const draft = getDraftRuleFromModal();

  $('rule-position-group').classList.toggle('hidden', draft.action !== 'position');
  $('rule-position-label').textContent = `${draft.position}%`;
  setRangeFill($('rule-position'));

  const isSolar = draft.trigger === 'sunrise' || draft.trigger === 'sunset';
  $('rule-fixed-group').classList.toggle('hidden', isSolar);
  $('rule-solar-group').classList.toggle('hidden', !isSolar);

  $('rule-offset-label').textContent = formatOffset(draft.offsetMin);
  setRangeFill($('rule-offset'));

  const { lat, lon } = getCurrentLatLon();
  const todaySun = computeSunTimes(new Date(), lat, lon);
  const evaluated = evaluateRuleTime(draft, todaySun);
  $('rule-preview-time').textContent = evaluated.timeStr;
  $('rule-preview-clamped').classList.toggle('hidden', !evaluated.clamped);
}

function openScheduleModal(rule = null) {
  const isEdit = Boolean(rule);
  const data = rule ? { ...rule } : createEmptyRule();
  state.editingRule = isEdit ? data : null;

  $('schedule-modal-title').textContent = isEdit ? 'Modifier la programmation' : 'Nouvelle programmation';
  $('rule-id').value = data.id;
  $('rule-name').value = data.name || '';
  populateRuleTargetSelect(data.target || 'all');

  // Action
  document.querySelectorAll('#rule-action-group .pill-radio').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.action === (data.action || 'open'));
  });
  $('rule-position').value = String(data.position ?? 50);

  // Trigger
  document.querySelectorAll('#rule-trigger-group .pill-radio').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.trigger === (data.trigger || 'fixed'));
  });

  const hh = String(data.hour ?? 7).padStart(2, '0');
  const mm = String(data.minute ?? 30).padStart(2, '0');
  $('rule-time').value = `${hh}:${mm}`;
  $('rule-offset').value = String(data.offsetMin ?? 0);
  $('rule-min-time').value = data.minTime || '';
  $('rule-max-time').value = data.maxTime || '';

  // Days
  const activeDays = Array.isArray(data.days) ? data.days : PRESETS.weekdays;
  document.querySelectorAll('#rule-days-selector .day-btn').forEach((btn) => {
    btn.classList.toggle('active', activeDays.includes(Number(btn.dataset.day)));
  });

  $('btn-delete-rule-modal').classList.toggle('hidden', !isEdit);
  updateModalDynamicFields();
  $('schedule-modal').classList.remove('hidden');
}

function closeScheduleModal() {
  $('schedule-modal').classList.add('hidden');
  state.editingRule = null;
}

// ============================================================================
// Modal Confirmation Générique
// ============================================================================
function openConfirmModal(title, message, onConfirm) {
  $('confirm-modal-title').textContent = title;
  $('confirm-modal-message').textContent = message;
  state.confirmCallback = onConfirm;
  $('confirm-modal').classList.remove('hidden');
}

function closeConfirmModal() {
  $('confirm-modal').classList.add('hidden');
  state.confirmCallback = null;
}

// ============================================================================
// Onglet 3 : Appairage Zigbee & CalypsOne
// ============================================================================
function renderPairingTab() {
  const st = state.status;
  if (!st) return;

  const paired = Boolean(st.zigbeePaired);
  const permitJoin = Boolean(st.zigbeePermitJoin);
  const remSec = Math.max(0, Number(st.zigbeePermitJoinRemainingSec) || 0);

  // Notification de succès dès détection d'un nouvel appairage
  if (state.wasPermitJoin && !permitJoin && paired) {
    showToast('Volet Profalux appairé avec succès !', 'success', 4500);
    vibrate(60);
  }
  state.wasPermitJoin = permitJoin;

  const iconWrap = $('pairing-status-icon');
  if (iconWrap) {
    if (permitJoin) {
      iconWrap.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="4 3"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    } else if (paired) {
      iconWrap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    } else {
      iconWrap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 13a10 10 0 0 1 14 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8.5 16.5a5.2 5.2 0 0 1 7 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="19.5" r="1.4" fill="currentColor"/></svg>';
    }
  }
  $('pairing-status-title').textContent = permitJoin
    ? 'Recherche de volet en cours…'
    : paired
      ? `Volet appairé${st.pairedDeviceName ? ` — ${st.pairedDeviceName}` : ''}`
      : 'Aucun volet appairé';
  $('pairing-status-desc').textContent = permitJoin
    ? `Réseau Zigbee ouvert (${remSec} s restantes). Faites 4 appuis courts + 1 appui long (15 s) sur R.`
    : paired
      ? "L'ESP32-C6 communique avec votre moteur Profalux."
      : "Lancez l'étape 1 ci-dessous pour associer votre moteur CalypsHOME.";

  $('pairing-mode-badge').textContent = st.zigbeeMode || 'window_covering';

  const timerWrap = $('pairing-timer-wrap');
  const startBtn = $('btn-start-pairing');
  if (permitJoin && remSec > 0) {
    timerWrap.classList.remove('hidden');
    startBtn.disabled = true;
    startBtn.textContent = `Réseau ouvert (${remSec} s)…`;

    const total = Math.max(state.pairTotalDuration, remSec, 1);
    const ratio = Math.max(0, Math.min(1, remSec / total));
    $('pairing-countdown-text').textContent = `${remSec}s`;
    $('pairing-progress-bar').style.width = `${Math.round(ratio * 100)}%`;

    const ring = $('pairing-ring-progress');
    if (ring) {
      ring.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
      ring.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - ratio)}`;
    }
  } else {
    timerWrap.classList.add('hidden');
    startBtn.disabled = false;
    startBtn.textContent = "Ouvrir l'appairage Zigbee";
  }
}

function toggleHelperChrono15s() {
  const btn = $('btn-helper-15s');
  const wrap = $('chrono-15s-wrap');
  const countEl = $('chrono-15s-count');
  const statusEl = $('chrono-15s-status');
  const barEl = $('chrono-15s-bar');

  if (state.chronoTimer) {
    clearInterval(state.chronoTimer);
    state.chronoTimer = null;
    wrap.classList.add('hidden');
    btn.textContent = "⏱️ Lancer le chrono d'aide (15 secondes)";
    return;
  }

  const startMs = Date.now();
  const targetMs = 15000;
  wrap.classList.remove('hidden');
  btn.textContent = '⏹️ Arrêter le chrono';
  statusEl.textContent = 'Maintenez le trombone appuyé dans R…';
  vibrate(25);

  state.chronoTimer = setInterval(() => {
    const elapsed = Date.now() - startMs;
    const sec = Math.min(15, elapsed / 1000);
    const pct = Math.min(100, (elapsed / targetMs) * 100);
    countEl.textContent = `${sec.toFixed(1)} / 15 s`;
    barEl.style.width = `${pct}%`;

    if (elapsed >= targetMs) {
      clearInterval(state.chronoTimer);
      state.chronoTimer = null;
      statusEl.textContent = '✅ 15 secondes atteintes ! Vous pouvez relâcher.';
      btn.textContent = "⏱️ Relancer le chrono (15 secondes)";
      vibrate([80, 50, 120]);
      showToast('15 secondes atteintes — relâchez le bouton R !', 'success', 4000);
    }
  }, 100);
}

// ============================================================================
// Onglet 4 : Réglages & Logs
// ============================================================================
function populateCitySelect() {
  const select = $('select-city');
  if (!select) return;
  select.innerHTML = '';

  CITIES.forEach((c, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = c.name;
    select.appendChild(opt);
  });

  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Position personnalisée / GPS';
  select.appendChild(customOpt);
}

function updateSettingsSolarPreview() {
  const lat = Number($('input-lat').value);
  const lon = Number($('input-lon').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const sun = computeSunTimes(new Date(), lat, lon);
  $('settings-solar-preview').textContent =
    `Aujourd'hui : Lever ${sun.sunrise} · Coucher ${sun.sunset} (${formatDayLength(sun.dayLengthMin)})`;
}

function syncSettingsFormFromState() {
  const conn = api.getConnection();
  $('btn-mode-sim').classList.toggle('active', conn.simulationMode);
  $('btn-mode-real').classList.toggle('active', !conn.simulationMode);
  $('input-host').value = conn.host;

  const cfg = state.config;
  $('input-lat').value = Number(cfg.latitude ?? 46.5197).toFixed(4);
  $('input-lon').value = Number(cfg.longitude ?? 6.5660).toFixed(4);
  $('input-timezone').value = cfg.timezone || 'CET-1CEST,M3.5.0,M10.5.0/3';
  $('select-zigbee-mode').value = cfg.zigbeeMode || 'window_covering';
  $('input-travel-time').value = String(cfg.travelTimeSec ?? 25);
  $('input-hostname').value = cfg.hostname || 'volet';
  $('input-invert-dir').checked = Boolean(cfg.invertDirection);

  // Sélection ville correspondante
  const cityIdx = CITIES.findIndex(
    (c) =>
      Math.abs(c.lat - Number(cfg.latitude)) < 0.02 &&
      Math.abs(c.lon - Number(cfg.longitude)) < 0.02
  );
  $('select-city').value = cityIdx >= 0 ? String(cityIdx) : 'custom';

  updateSettingsSolarPreview();
}

function renderDeviceStats() {
  const st = state.status;
  const conn = api.getConnection();
  if (!st) return;

  $('stat-wifi').textContent = conn.simulationMode
    ? 'Simulateur'
    : state.online && st.wifiConnected
      ? 'Wi-Fi OK'
      : 'Hors ligne';
  $('stat-ip').textContent = st.ip || '—';
  $('stat-rssi').textContent = typeof st.rssi === 'number' ? `${st.rssi} dBm` : '—';
  $('stat-fw').textContent = st.firmwareVersion ? `v${st.firmwareVersion}` : '—';
  $('stat-ntp').textContent = st.ntpSynced ? 'Synchronisée' : 'En attente';
  $('stat-uptime').textContent = formatUptime(st.uptimeSec);
}

function renderLogsViewer() {
  const viewer = $('logs-viewer');
  if (!viewer) return;
  const levelFilter = $('select-log-level')?.value || 'all';
  const filtered = state.logs.filter((entry) =>
    levelFilter === 'all' ? true : entry.level === levelFilter
  );

  viewer.innerHTML = '';
  if (!filtered.length) {
    viewer.innerHTML = '<div class="log-empty">Aucune entrée de journal à afficher.</div>';
    return;
  }

  for (const item of filtered) {
    const row = document.createElement('div');
    row.className = 'log-line';
    const lvl = item.level || 'info';
    row.innerHTML = `
      <span class="log-ts">${item.ts || '--:--:--'}</span>
      <span class="log-lvl log-lvl-${lvl}">${lvl}</span>
      <span class="log-msg"></span>
    `;
    row.querySelector('.log-msg').textContent = item.msg || '';
    viewer.appendChild(row);
  }
  viewer.scrollTop = viewer.scrollHeight;
}

async function refreshLogs() {
  try {
    const res = await api.getLogs();
    state.logs = Array.isArray(res?.logs) ? res.logs : [];
    renderLogsViewer();
  } catch {
    // Ne pas bloquer l'UI si l'ESP32 est hors ligne
  }
}

// ============================================================================
// Synchronisation globale & Polling intelligent
// ============================================================================
function handleStatusUpdate(newStatus) {
  if (!newStatus) return;
  state.online = true;
  state.status = newStatus;
  if (typeof newStatus.vacationMode === 'boolean') {
    state.vacationMode = newStatus.vacationMode;
  }
  home.syncPrimaryShutterPosition(newStatus.position, Boolean(newStatus.moving));
  renderConnectionIndicators();
  if (state.activeTab === 'maison') renderMaisonTab();
  renderVoletTab();
  renderDeviceStats();
  if (state.activeTab === 'appairage') {
    renderPairingTab();
  }
  if (state.activeTab === 'reglages' && api.getConnection().simulationMode) {
    refreshLogs();
  }
}

async function loadAllData({ silent = false } = {}) {
  try {
    const [status, schedData, deviceCfg] = await Promise.all([
      api.getStatus(),
      api.getSchedules(),
      api.getDeviceConfig(),
    ]);

    state.online = true;
    state.status = status;
    state.vacationMode = Boolean(schedData?.vacationMode);
    state.schedules = Array.isArray(schedData?.schedules) ? schedData.schedules : [];
    if (deviceCfg && typeof deviceCfg === 'object') {
      state.config = { ...state.config, ...deviceCfg };
    }

    syncSettingsFormFromState();
    renderConnectionIndicators();
    renderVoletTab();
    renderSchedulesTab();
    renderPairingTab();
    renderDeviceStats();
    await refreshLogs();
  } catch (err) {
    state.online = false;
    renderConnectionIndicators();
    renderDeviceStats();
    if (!silent) {
      showToast(err.message || 'ESP32-C6 injoignable — vérifiez le Wi-Fi ou activez la Simulation', 'error', 4200);
    }
  }
}

function startPollingLoop() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    const conn = api.getConnection();
    // En simulation, onStateChange pousse déjà chaque changement ; on rafraîchit juste l'horloge
    if (conn.simulationMode) {
      const st = await api.getStatus();
      handleStatusUpdate(st);
      return;
    }

    // En mode réel, polling régulier
    try {
      const st = await api.getStatus();
      handleStatusUpdate(st);
    } catch {
      if (state.online) {
        state.online = false;
        renderConnectionIndicators();
        renderDeviceStats();
      }
    }
  }, 2500);
}

// ============================================================================
// Envoi des Commandes Volet
// ============================================================================
async function sendControl(action, value) {
  vibrate(14);
  const selected = home.getSelectedDevice();
  try {
    await home.controlDevice(selected ? selected.id : 'shutter_1', action, value);
    if ((!selected || selected.id === 'shutter_1') && !api.getConnection().simulationMode) {
      const st = await api.getStatus();
      handleStatusUpdate(st);
    }
  } catch (err) {
    showToast(err.message || 'Échec de la commande volet', 'error');
  }
}

// ============================================================================
// Binding de tous les événements UI
// ============================================================================
function bindEvents() {
  // Navigation tabs (sidebar + bottom nav)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('conn-badge').addEventListener('click', () => switchTab('reglages'));
  $('next-schedule-card').addEventListener('click', () => switchTab('horaires'));
  $('btn-goto-horaires-vac').addEventListener('click', () => switchTab('horaires'));

  // Theme toggles
  $('btn-theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'light' ? 'dark' : 'light');
  });
  $('btn-theme-dark').addEventListener('click', () => applyTheme('dark'));
  $('btn-theme-light').addEventListener('click', () => applyTheme('light'));

  // Commandes globales Ma Maison
  document.querySelectorAll('#home-scope-chips [data-home-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.homeScope = btn.dataset.homeScope;
      renderMaisonTab();
    });
  });

  $('btn-home-open-all').addEventListener('click', async () => {
    vibrate(16);
    const n = await home.controlGroup(state.homeScope, 'open');
    showToast(`Ouverture lancée sur ${n} équipement(s)`, 'success', 2400);
  });
  $('btn-home-half-all').addEventListener('click', async () => {
    vibrate(16);
    const n = await home.controlGroup(state.homeScope, 'position', 50);
    showToast(`Mi-hauteur 50% sur ${n} équipement(s)`, 'info', 2400);
  });
  $('btn-home-stop-all').addEventListener('click', async () => {
    vibrate(16);
    await home.controlGroup(state.homeScope, 'stop');
    showToast('Arrêt général envoyé', 'info', 2000);
  });
  $('btn-home-close-all').addEventListener('click', async () => {
    vibrate(16);
    const n = await home.controlGroup(state.homeScope, 'close');
    showToast(`Fermeture lancée sur ${n} équipement(s)`, 'info', 2400);
  });

  $('btn-sched-mode-shared').addEventListener('click', async () => {
    home.setAllScheduleMode('shared');
    await home.syncToRemote({ triggerDownload: true });
    showToast('Mode commun activé & maison synchronisée', 'success');
  });
  $('btn-sched-mode-custom').addEventListener('click', async () => {
    home.setAllScheduleMode('custom');
    await home.syncToRemote({ triggerDownload: true });
    showToast('Mode individuel activé & maison synchronisée', 'info');
  });

  // Export / Import manuel + Auto-export à chaque validation
  $('btn-export-home').addEventListener('click', async () => {
    await home.syncToRemote({ triggerDownload: false });
    home.downloadHomeJson();
    showToast('Maison exportée (ma-maison-volet.json)', 'success');
  });
  $('btn-import-home').addEventListener('click', () => {
    $('input-import-home-file').click();
  });
  $('input-import-home-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (home.importHomePayload(parsed, { fromRemote: false })) {
        await home.syncToRemote({ triggerDownload: false });
        renderMaisonTab();
        renderVoletTab();
        showToast('Répartition des pièces importée & synchronisée !', 'success');
      } else {
        showToast('Fichier JSON non reconnu', 'error');
      }
    } catch {
      showToast('Impossible de lire ce fichier JSON', 'error');
    }
  });
  $('input-auto-export-home')?.addEventListener('change', (e) => {
    home.setAutoExportEnabled(e.target.checked);
    showToast(
      e.target.checked ? 'Export auto activé à chaque validation' : 'Export fichier désactivé (synchro PC/ESP32 toujours active)',
      'info'
    );
  });

  // Modal Équipement (ajouter / renommer / configurer)
  $('btn-add-device').addEventListener('click', () => openDeviceModal(null));
  $('btn-close-device-modal').addEventListener('click', closeDeviceModal);
  $('btn-cancel-device-modal').addEventListener('click', closeDeviceModal);
  $('dev-protocol').addEventListener('change', updateDeviceModalVisibility);
  $('device-modal').addEventListener('click', (e) => {
    if (e.target === $('device-modal')) closeDeviceModal();
  });
  $('device-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('dev-id').value;
    const payload = {
      name: $('dev-name').value.trim(),
      room: $('dev-room').value.trim(),
      protocol: $('dev-protocol').value,
      scheduleMode: $('dev-sched-mode').value,
      hasWindow: $('dev-protocol').value === 'velux_active' && $('dev-has-window').checked,
      openProfaluxId: $('dev-openprofalux-id')?.value.trim() || '',
      host: $('dev-host').value.trim(),
    };
    if (id) {
      home.updateDeviceMeta(id, payload);
    } else {
      home.addDevice(payload);
    }
    closeDeviceModal();
    const res = await home.syncToRemote({ triggerDownload: true });
    const suffix = res.downloaded ? ' + exporté (ma-maison-volet.json)' : res.localFile || res.esp32 ? ' + synchronisé' : '';
    showToast((id ? 'Équipement enregistré' : 'Équipement ajouté') + suffix, 'success');
  });
  $('btn-delete-device-modal').addEventListener('click', async () => {
    const id = $('dev-id').value;
    if (!id) return;
    home.removeDevice(id);
    closeDeviceModal();
    await home.syncToRemote({ triggerDownload: true });
    showToast('Équipement supprimé & maison exportée', 'info');
  });

  // Contrôle fenêtre de toit ouvrante (onglet Volet)
  $('btn-velux-win-close').addEventListener('click', () => {
    const sel = home.getSelectedDevice();
    if (sel?.hasWindow) home.controlDevice(sel.id, 'close', 0, { channel: 'window' });
  });
  $('btn-velux-win-vent').addEventListener('click', () => {
    const sel = home.getSelectedDevice();
    if (sel?.hasWindow) home.controlDevice(sel.id, 'position', 25, { channel: 'window' });
  });
  $('btn-velux-win-open').addEventListener('click', () => {
    const sel = home.getSelectedDevice();
    if (sel?.hasWindow) home.controlDevice(sel.id, 'open', 100, { channel: 'window' });
  });

  // Réglages Passerelle VELUX ACTIVE (HomeKit 8 chiffres)
  $('btn-velux-sim').addEventListener('click', () => {
    home.saveVeluxConfig({ simulationMode: true });
    syncVeluxForm();
    showToast('VELUX ACTIVE en mode Simulation', 'info');
  });
  $('btn-velux-real').addEventListener('click', () => {
    home.saveVeluxConfig({ simulationMode: false });
    syncVeluxForm();
    refreshVeluxBridgeUI();
    showToast('Mode VELUX Réels activé', 'success');
  });
  $('btn-velux-scan').addEventListener('click', () => {
    refreshVeluxBridgeUI();
  });
  $('btn-velux-pair-pin').addEventListener('click', async () => {
    const pin = $('input-velux-pin').value.trim();
    if (!pin) {
      showToast('Entre les 8 chiffres du code HomeKit (ex : 123-45-678)', 'warn');
      return;
    }
    const btn = $('btn-velux-pair-pin');
    btn.disabled = true;
    btn.textContent = 'Appairage…';
    try {
      const res = await home.pairVeluxWithPin(pin);
      if (res && res.ok) {
        $('input-velux-pin').value = '';
        syncVeluxForm();
        await refreshVeluxBridgeUI({ quiet: true });
        await home.syncToRemote({ triggerDownload: false });
        renderMaisonTab();
        showToast(`Passerelle VELUX appairée ! ${(res.accessories || []).length} VELUX connectés !`, 'success', 4500);
      } else {
        showToast(res?.error || "Échec de l'appairage HomeKit", 'error', 5500);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Appairer';
    }
  });
  $('btn-velux-sync-pos').addEventListener('click', async () => {
    await refreshVeluxBridgeUI();
    renderMaisonTab();
    showToast('Positions VELUX actualisées', 'success', 2000);
  });
  $('btn-velux-unpair').addEventListener('click', async () => {
    await home.unpairVeluxBridge();
    syncVeluxForm();
    await refreshVeluxBridgeUI({ quiet: true });
    showToast('Passerelle VELUX dissociée', 'info');
  });
  $('btn-save-velux-bridge')?.addEventListener('click', async () => {
    const url = $('input-velux-pc-bridge').value.trim() || 'http://192.168.1.100:8765';
    home.saveVeluxConfig({ pcBridgeUrl: url });
    await home.syncToRemote({ triggerDownload: false });
    showToast(`Pont VELUX PC enregistré : ${url}`, 'success');
  });

  // Commandes Chauffage (NodOn Fil Pilote Zigbee) & Chauffe-eau (Shelly Wi-Fi)
  $('climate-section')?.addEventListener('click', async (e) => {
    const allBtn = e.target.closest('[data-all-heaters]');
    if (allBtn) {
      const mode = allBtn.dataset.allHeaters;
      await home.setAllHeatersMode(mode);
      renderClimateSection();
      showToast(`Tous les radiateurs → ${mode}`, 'success', 2200);
      return;
    }
    const hBtn = e.target.closest('[data-heater-id]');
    if (hBtn) {
      const res = await home.setHeaterMode(hBtn.dataset.heaterId, hBtn.dataset.heaterMode);
      renderClimateSection();
      if (res.ok) {
        const suffix = res.simulated ? ' (adresse Zigbee non réglée)' : res.via === '4g' ? ' (via 4G)' : '';
        showToast(`Chauffage mis à jour${suffix}`, 'success', 2200);
      } else {
        showToast(res.error || 'Erreur chauffage', 'error', 3500);
      }
      return;
    }
    const editH = e.target.closest('[data-edit-heater]');
    if (editH) {
      const h = home.getClimateState().heaters.find((x) => x.id === editH.dataset.editHeater);
      if (!h) return;
      const addr = window.prompt(`Adresse Zigbee du module NodOn pour "${h.name}" (ex: 0x1234) :`, h.addr || '');
      if (addr !== null) {
        home.updateHeaterConfig(h.id, { addr });
        renderClimateSection();
        showToast(`Adresse enregistrée pour ${h.name}`, 'success');
      }
      return;
    }
    const whBtn = e.target.closest('[data-wh-id]');
    if (whBtn) {
      const turnOn = whBtn.dataset.whOn === 'true';
      const res = await home.setWaterHeaterState(whBtn.dataset.whId, turnOn);
      renderClimateSection();
      if (res.ok) {
        const suffix = res.via === '4g' ? ' (via 4G)' : '';
        showToast(`Chauffe-eau ${turnOn ? 'allumé' : 'coupé'}${suffix}`, 'success', 2200);
      } else {
        showToast(res.error || 'Chauffe-eau Shelly injoignable', 'error', 3500);
      }
      return;
    }
    const editWh = e.target.closest('[data-edit-wh]');
    if (editWh) {
      const w = home.getClimateState().waterHeaters.find((x) => x.id === editWh.dataset.editWh);
      if (!w) return;
      const host = window.prompt(`Adresse IP locale du Shelly pour "${w.name}" (ex: http://192.168.1.51) :`, w.host || '');
      if (host !== null) {
        home.updateWaterHeaterConfig(w.id, { host });
        renderClimateSection();
        showToast(`IP Shelly enregistrée pour ${w.name}`, 'success');
      }
    }
  });

  // Enrôlement 868 MHz (CC1101 intégré sur ESP32-C6)
  document.querySelectorAll('[data-enrol-cc1101]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const shutterId = btn.dataset.enrolCc1101;
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Émission 5s...';
      try {
        await home.enrolCC1101Shutter(shutterId);
        showToast(`Trame d'enrôlement envoyée pour ${shutterId} !`, 'success', 4000);
      } catch (err) {
        showToast(err.message || 'Échec enrôlement CC1101', 'error', 4200);
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  });

  // Réglages OpenProfalux 868 MHz (ESP32 + CC1101)
  $('btn-openprofalux-sim')?.addEventListener('click', async () => {
    home.saveOpenProfaluxConfig({ simulationMode: true });
    syncVeluxForm();
    await home.syncToRemote({ triggerDownload: false });
    showToast('OpenProfalux 868 MHz en mode Simulation', 'info');
  });
  $('btn-openprofalux-real')?.addEventListener('click', async () => {
    home.saveOpenProfaluxConfig({ simulationMode: false });
    syncVeluxForm();
    await home.syncToRemote({ triggerDownload: false });
    showToast('OpenProfalux 868 MHz en mode Boîtier Réel', 'success');
  });
  $('btn-save-openprofalux')?.addEventListener('click', async () => {
    const host = $('input-openprofalux-host').value.trim() || 'http://openprofalux.local';
    const sim = $('btn-openprofalux-sim').classList.contains('active');
    home.saveOpenProfaluxConfig({ host, simulationMode: sim });
    await home.syncToRemote({ triggerDownload: false });
    if (sim) {
      showToast('Adresse OpenProfalux sauvegardée (Simulation active)', 'info');
      return;
    }
    const test = await home.testOpenProfaluxConnection();
    if (test.ok) {
      showToast(`Boîtier OpenProfalux connecté sur ${host} !`, 'success');
    } else {
      showToast(test.error || 'Boîtier OpenProfalux injoignable', 'warn', 4200);
    }
  });
  $('btn-open-openprofalux-ui')?.addEventListener('click', () => {
    const host = ($('input-openprofalux-host')?.value.trim() || 'http://openprofalux.local').replace(/\/+$/, '');
    window.open(host, '_blank', 'noopener');
  });

  // Commandes Volet
  $('btn-open').addEventListener('click', () => sendControl('open'));
  $('btn-stop').addEventListener('click', () => sendControl('stop'));
  $('btn-close').addEventListener('click', () => sendControl('close'));

  const slider = $('position-slider');
  slider.addEventListener('input', () => {
    state.isSliderDragging = true;
    setRangeFill(slider);
    renderShutterPosition(Number(slider.value), { fromDrag: true });
  });
  slider.addEventListener('change', () => {
    state.isSliderDragging = false;
    const val = Number(slider.value);
    renderShutterPosition(val, { fromDrag: false });
    sendControl('position', val);
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pos = Number(btn.dataset.pos);
      if (pos === 100) sendControl('open');
      else if (pos === 0) sendControl('close');
      else sendControl('position', pos);
    });
  });

  // Onglet Horaires
  $('btn-add-schedule').addEventListener('click', () => openScheduleModal(null));
  $('btn-add-schedule-empty').addEventListener('click', () => openScheduleModal(null));

  $('toggle-vacation').addEventListener('change', async (e) => {
    const vac = e.target.checked;
    await persistSchedules(
      vac,
      state.schedules,
      vac ? 'Mode Vacances activé — programmations en pause' : 'Mode Vacances désactivé — horaires actifs'
    );
  });

  // Modal Horaire
  $('btn-close-schedule-modal').addEventListener('click', closeScheduleModal);
  $('btn-cancel-schedule-modal').addEventListener('click', closeScheduleModal);
  $('schedule-modal').addEventListener('click', (e) => {
    if (e.target === $('schedule-modal')) closeScheduleModal();
  });

  document.querySelectorAll('#rule-action-group .pill-radio').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#rule-action-group .pill-radio').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      updateModalDynamicFields();
    });
  });

  document.querySelectorAll('#rule-trigger-group .pill-radio').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#rule-trigger-group .pill-radio').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      updateModalDynamicFields();
    });
  });

  ['rule-position', 'rule-time', 'rule-offset', 'rule-min-time', 'rule-max-time'].forEach((id) => {
    $(id).addEventListener('input', updateModalDynamicFields);
  });

  document.querySelectorAll('[data-clear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.clear);
      if (target) {
        target.value = '';
        updateModalDynamicFields();
      }
    });
  });

  document.querySelectorAll('#rule-days-selector .day-btn').forEach((btn) => {
    btn.addEventListener('click', () => btn.classList.toggle('active'));
  });

  document.querySelectorAll('[data-day-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[btn.dataset.dayPreset] || PRESETS.everyday;
      document.querySelectorAll('#rule-days-selector .day-btn').forEach((dayBtn) => {
        dayBtn.classList.toggle('active', preset.includes(Number(dayBtn.dataset.day)));
      });
    });
  });

  $('btn-delete-rule-modal').addEventListener('click', () => {
    if (!state.editingRule) return;
    const ruleToDelete = state.editingRule;
    closeScheduleModal();
    openConfirmModal(
      'Supprimer la règle',
      `Voulez-vous supprimer définitivement « ${ruleToDelete.name} » ?`,
      async () => {
        const updated = state.schedules.filter((r) => r.id !== ruleToDelete.id);
        await persistSchedules(state.vacationMode, updated, 'Règle supprimée');
      }
    );
  });

  $('schedule-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const draft = getDraftRuleFromModal();
    if (!draft.name) {
      showToast('Veuillez donner un nom à la règle.', 'warn');
      $('rule-name').focus();
      return;
    }
    if (!draft.days.length) {
      showToast('Sélectionnez au moins un jour de la semaine.', 'warn');
      return;
    }

    const exists = state.schedules.some((r) => r.id === draft.id);
    const updated = exists
      ? state.schedules.map((r) => (r.id === draft.id ? draft : r))
      : [...state.schedules, draft];

    closeScheduleModal();
    await persistSchedules(
      state.vacationMode,
      updated,
      exists ? 'Programmation mise à jour' : 'Nouvelle programmation ajoutée'
    );
  });

  // Modal Confirmation
  $('btn-close-confirm').addEventListener('click', closeConfirmModal);
  $('btn-confirm-cancel').addEventListener('click', closeConfirmModal);
  $('confirm-modal').addEventListener('click', (e) => {
    if (e.target === $('confirm-modal')) closeConfirmModal();
  });
  $('btn-confirm-ok').addEventListener('click', async () => {
    const cb = state.confirmCallback;
    closeConfirmModal();
    if (typeof cb === 'function') await cb();
  });

  // Onglet Appairage
  document.querySelectorAll('[data-pair-duration]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-pair-duration]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.selectedPairDuration = Number(btn.dataset.pairDuration) || 120;
    });
  });

  $('btn-start-pairing').addEventListener('click', async () => {
    vibrate(25);
    state.pairTotalDuration = state.selectedPairDuration;
    try {
      await api.startPairing(state.selectedPairDuration);
      showToast(`Réseau Zigbee ouvert pour ${state.selectedPairDuration} s`, 'info', 4000);
      const st = await api.getStatus();
      handleStatusUpdate(st);
      renderPairingTab();
    } catch (err) {
      showToast(err.message || "Impossible d'ouvrir l'appairage Zigbee", 'error');
    }
  });

  $('btn-helper-15s').addEventListener('click', toggleHelperChrono15s);
  $('btn-test-open').addEventListener('click', () => sendControl('open'));
  $('btn-test-stop').addEventListener('click', () => sendControl('stop'));
  $('btn-test-close').addEventListener('click', () => sendControl('close'));

  $('btn-refresh-pairing').addEventListener('click', async () => {
    await loadAllData();
    showToast('Statut Zigbee actualisé', 'info');
  });

  $('btn-reset-zigbee').addEventListener('click', () => {
    openConfirmModal(
      'Réinitialiser Zigbee',
      "Cette action efface uniquement l'appairage Zigbee du volet sur l'ESP32-C6 (votre Wi-Fi est conservé). Continuer ?",
      async () => {
        try {
          await api.resetZigbee();
          showToast('Appairage Zigbee réinitialisé', 'warn');
          await loadAllData({ silent: true });
        } catch (err) {
          showToast(err.message || 'Échec de la réinitialisation Zigbee', 'error');
        }
      }
    );
  });

  // Onglet Réglages — Connexion
  $('btn-mode-sim').addEventListener('click', async () => {
    api.setConnection({ simulationMode: true });
    syncSettingsFormFromState();
    await loadAllData({ silent: true });
    showToast('Mode Simulation activé', 'info');
  });

  $('btn-mode-real').addEventListener('click', async () => {
    const host = $('input-host').value.trim() || 'http://volet.local';
    api.setConnection({ host, simulationMode: false });
    syncSettingsFormFromState();
    await loadAllData();
  });

  document.querySelectorAll('[data-fill-host]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('input-host').value = btn.dataset.fillHost;
    });
  });

  $('btn-save-connection').addEventListener('click', async () => {
    const host = $('input-host').value.trim() || 'http://volet.local';
    const simMode = $('btn-mode-sim').classList.contains('active');
    api.setConnection({ host, simulationMode: simMode });
    await loadAllData();
    if (state.online) {
      showToast(simMode ? 'Simulateur connecté' : `Connecté à ${host}`, 'success');
    }
  });

  // Onglet Réglages — Villes & GPS
  $('select-city').addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'custom') return;
    const city = CITIES[Number(val)];
    if (!city) return;
    $('input-lat').value = city.lat.toFixed(4);
    $('input-lon').value = city.lon.toFixed(4);
    if (city.timezone) $('input-timezone').value = city.timezone;
    updateSettingsSolarPreview();
  });

  $('input-lat').addEventListener('input', () => {
    $('select-city').value = 'custom';
    updateSettingsSolarPreview();
  });
  $('input-lon').addEventListener('input', () => {
    $('select-city').value = 'custom';
    updateSettingsSolarPreview();
  });

  $('btn-use-gps').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Géolocalisation non disponible sur cet appareil', 'warn');
      return;
    }
    showToast('Localisation GPS en cours…', 'info', 2000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        $('input-lat').value = pos.coords.latitude.toFixed(4);
        $('input-lon').value = pos.coords.longitude.toFixed(4);
        $('select-city').value = 'custom';
        updateSettingsSolarPreview();
        showToast('Position GPS récupérée ! Cliquez sur Enregistrer.', 'success');
      },
      () => {
        showToast('Autorisation GPS refusée ou signal indisponible', 'error');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  });

  $('btn-save-device-config').addEventListener('click', async () => {
    const cityVal = $('select-city').value;
    const selectedCity = cityVal !== 'custom' ? CITIES[Number(cityVal)] : null;

    const payload = {
      city: selectedCity ? (selectedCity.city || selectedCity.name) : 'Position GPS',
      latitude: Number($('input-lat').value) || 46.5197,
      longitude: Number($('input-lon').value) || 6.5660,
      timezone: $('input-timezone').value.trim() || 'CET-1CEST,M3.5.0,M10.5.0/3',
      zigbeeMode: $('select-zigbee-mode').value || 'window_covering',
      invertDirection: $('input-invert-dir').checked,
      travelTimeSec: Math.max(5, Math.min(120, Number($('input-travel-time').value) || 25)),
      hostname: ($('input-hostname').value.trim() || 'volet').toLowerCase().replace(/[^a-z0-9-]/g, ''),
    };

    try {
      await api.saveDeviceConfig(payload);
      state.config = { ...state.config, ...payload };
      renderVoletTab();
      renderSchedulesTab();
      renderPairingTab();
      showToast('Réglages enregistrés avec succès', 'success');
    } catch (err) {
      showToast(err.message || "Erreur lors de l'enregistrement sur l'ESP32", 'error');
    }
  });

  // Logs
  $('btn-refresh-logs').addEventListener('click', async () => {
    await refreshLogs();
    showToast('Journaux actualisés', 'info', 1800);
  });
  $('select-log-level').addEventListener('change', renderLogsViewer);
  $('btn-copy-logs').addEventListener('click', async () => {
    const text = state.logs.map((l) => `[${l.ts}] [${l.level}] ${l.msg}`).join('\n');
    try {
      await navigator.clipboard.writeText(text || 'Aucun log');
      showToast('Journaux copiés dans le presse-papiers', 'success');
    } catch {
      showToast('Copie impossible sur ce navigateur', 'warn');
    }
  });

  // PWA beforeinstallprompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('btn-pwa-install')?.classList.remove('hidden');
  });

  $('btn-pwa-install')?.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    $('btn-pwa-install').classList.add('hidden');
    if (outcome === 'accepted') {
      showToast("Application ajoutée à l'écran d'accueil !", 'success');
    }
  });

  // Touche Échap pour fermer les modals
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('schedule-modal').classList.contains('hidden')) closeScheduleModal();
      if (!$('confirm-modal').classList.contains('hidden')) closeConfirmModal();
    }
  });

  // Écouteur temps réel du simulateur / API & Maison
  api.onStateChange((updatedStatus) => {
    handleStatusUpdate(updatedStatus);
  });
  home.onChange(() => {
    if (state.activeTab === 'maison') renderMaisonTab();
    if (state.activeTab === 'volet') renderVoletTab();
  });
}

// ============================================================================
// Initialisation de l'application
// ============================================================================
async function bootstrap() {
  initTheme();
  initShutterSlats();
  initDirectWindowDrag();
  populateCitySelect();
  syncVeluxForm();
  bindEvents();
  registerServiceWorker();

  const initialHash = window.location.hash.replace('#', '');
  if (PAGE_TITLES[initialHash]) {
    switchTab(initialHash);
  } else {
    renderMaisonTab();
  }

  setRangeFill($('position-slider'));
  await loadAllData({ silent: true });
  const syncInfo = await home.syncFromRemote();
  syncVeluxForm();
  renderMaisonTab();
  renderVoletTab();
  if (home.recoveredFromV1) {
    showToast('Tes pièces modifiées ont été récupérées et sauvegardées !', 'success', 4500);
  } else if (syncInfo?.imported) {
    showToast('Configuration Ma Maison importée automatiquement', 'info', 2400);
  }
  startPollingLoop();
}

bootstrap();
