import { CITIES, computeSunTimes, formatMinutes, getSevenDayForecast } from './solar.js';
import { VoletApi } from './api.js';
import { DAYS_FR, PRESETS, evaluateRuleTime, getNextScheduledEvent, createEmptyRule } from './scheduler.js';
import { HomeManager, SCHEDULE_TARGETS, PILOT_WIRE_MODES } from './home.js?v=22';

const THEME_KEY = 'volet_profalux_theme_v2';
const PARENT_MODE_KEY = 'volet_profalux_parent_mode_v1';
const HEAT_PROTECT_KEY = 'volet_profalux_heat_protect_v1';
const HEAT_PROTECT_LAST_DAY_KEY = 'volet_profalux_heat_protect_last_day_v1';
const CRUSEILLES_WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=46.0342&longitude=6.1072&current=temperature_2m,rain,precipitation,weather_code&forecast_days=1';
const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // r=52 dans le SVG de compte à rebours
const DISPLAY_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Lu -> Di

const PAGE_TITLES = {
  maison: ['Ma Maison', 'Choisissez une pièce'],
  volets: ['Volets & VELUX', 'Contrôle rapide ou fin'],
  chauffage: ['Chauffage', 'Radiateurs & chauffe-eau'],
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
  previousTab: 'maison',
  expandedRooms: new Set(),
  voletsFilter: 'all',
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
  parentMode: false,
  heatProtectEnabled: true,
  weather: null,
  weatherTimer: null,
  aerationEndMs: 0,
  aerationTimer: null,
  lastRainAlertMs: 0,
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
  if (state.parentMode && !['maison', 'volets', 'chauffage', 'volet'].includes(tabId)) {
    tabId = 'maison';
  }
  if (tabId === 'maison' && state.activeTab === 'maison' && state.expandedRooms.size > 0) {
    state.expandedRooms.clear();
  }
  if (tabId === 'volet' && state.activeTab !== 'volet') {
    state.previousTab = state.activeTab;
  }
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
  } else if (tabId === 'volets') {
    renderVoletsTab();
  } else if (tabId === 'chauffage') {
    renderClimateSection();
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
      slider.value = String(toClosedPct(lastPos));
      setRangeFill(slider);
    }
  });

  glass.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    lastPos = computePosFromEvent(e);
    renderShutterPosition(lastPos, { fromDrag: true });
    const slider = $('position-slider');
    if (slider) {
      slider.value = String(toClosedPct(lastPos));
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

function toClosedPct(openPct) {
  return Math.max(0, Math.min(100, 100 - Math.round(Number(openPct) || 0)));
}

function renderShutterPosition(position, { fromDrag = false } = {}) {
  const pos = Math.max(0, Math.min(100, Math.round(Number(position) || 0)));
  const closedPct = toClosedPct(pos);

  const curtain = $('shutter-curtain');
  if (curtain) {
    curtain.classList.toggle('is-dragging', fromDrag);
    curtain.style.setProperty('--closed-pct', `${closedPct}%`);
  }

  $('shutter-position-text').textContent = String(closedPct);
  $('slider-value-label').textContent = `${closedPct}%`;

  const slider = $('position-slider');
  if (slider && !fromDrag) {
    slider.value = String(closedPct);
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

  // Toujours afficher le contrôle global compact et les scènes sur l'accueil
  document.querySelector('#tab-maison .home-hero-card')?.classList.remove('hidden');
  $('scenes-header-row')?.classList.remove('hidden');
  $('scenes-grid')?.classList.remove('hidden');

  const groups = home.getRoomsGrouped();
  const climate = home.getClimateState();
  const normRoom = (r) => String(r || '').trim().toLowerCase();

  // Regroupe volets/VELUX + chauffages + chauffe-eau par pièce
  const roomEntries = groups.map((grp) => {
    const rKey = normRoom(grp.room);
    const matchRoom = (itemRoom) => {
      const k = normRoom(itemRoom);
      if (!k) return false;
      if (k === rKey) return true;
      if (rKey === 'sdb' && k.includes('salle de bain')) return true;
      if (rKey.includes('bureau') && k.includes('bureau')) return true;
      if (rKey.includes('chambre') && k === 'chambre') return true;
      return false;
    };
    return {
      room: grp.room,
      devices: grp.devices,
      avgPosition: grp.avgPosition,
      heaters: (climate.heaters || []).filter((h) => matchRoom(h.room)),
      waterHeaters: (climate.waterHeaters || []).filter((w) => matchRoom(w.room)),
    };
  });

  // Ajoute aussi les pièces qui contiennent uniquement un radiateur ou chauffe-eau
  const assignedHeatIds = new Set(roomEntries.flatMap((e) => e.heaters.map((h) => h.id)));
  for (const h of (climate.heaters || [])) {
    if (assignedHeatIds.has(h.id)) continue;
    const rName = (h.room || 'Chauffage').trim();
    let existing = roomEntries.find((e) => normRoom(e.room) === normRoom(rName));
    if (!existing) {
      existing = { room: rName, devices: [], avgPosition: 100, heaters: [], waterHeaters: [] };
      roomEntries.push(existing);
    }
    existing.heaters.push(h);
  }
  const assignedWhIds = new Set(roomEntries.flatMap((e) => e.waterHeaters.map((w) => w.id)));
  const unassignedWh = (climate.waterHeaters || []).filter((w) => !assignedWhIds.has(w.id));
  if (unassignedWh.length > 0) {
    roomEntries.push({
      room: 'Chauffe-eau',
      devices: [],
      avgPosition: 100,
      heaters: [],
      waterHeaters: unassignedWh,
    });
  }

  const roomIcon = (name) => {
    const n = normRoom(name);
    if (n.includes('principale') || n.includes('salon') || n.includes('cuisine')) return '🛋️';
    if (n.includes('parent') || n.includes('chambre')) return '🛏️';
    if (n.includes('sdb') || n.includes('bain')) return '🚿';
    if (n.includes('mezzanine')) return '🪟';
    if (n.includes('bureau')) return '💻';
    if (n.includes('chauffe-eau')) return '💧';
    return '🏠';
  };

  const heading = document.createElement('div');
  heading.className = 'rooms-section-head';
  heading.innerHTML = '<h3>Pièces</h3>';
  roomsWrap.appendChild(heading);

  const accList = document.createElement('div');
  accList.className = 'rooms-accordion-list';

  for (const entry of roomEntries) {
    const isOpen = state.expandedRooms.has(entry.room);
    const wrap = document.createElement('section');
    wrap.className = `room-accordion${isOpen ? ' is-open' : ''}`;

    const parts = [];
    if (entry.devices.length > 0) {
      const veluxN = entry.devices.filter((d) => d.protocol === 'velux_active').length;
      const shutN = entry.devices.length - veluxN;
      if (veluxN > 0) parts.push(`${veluxN} VELUX`);
      if (shutN > 0) parts.push(`${shutN} volet${shutN > 1 ? 's' : ''}`);
    }
    if (entry.heaters.length > 0) parts.push(`${entry.heaters.length} radiateur${entry.heaters.length > 1 ? 's' : ''}`);
    if (entry.waterHeaters.length > 0) parts.push(`${entry.waterHeaters.length} chauffe-eau`);

    const statusBadge = entry.devices.length > 0
      ? `<span class="room-tile-pct">${toClosedPct(entry.avgPosition)}%</span>`
      : `<span class="room-tile-pct">${entry.waterHeaters.some((w) => w.on) ? 'ON' : 'OFF'}</span>`;

    const headBtn = document.createElement('button');
    headBtn.type = 'button';
    headBtn.className = 'room-tile-card room-accordion-head';
    headBtn.setAttribute('aria-expanded', String(isOpen));
    headBtn.innerHTML = `
      <div class="room-tile-icon">${roomIcon(entry.room)}</div>
      <div class="room-tile-body">
        <div class="room-tile-name"></div>
        <div class="room-tile-meta">${parts.join(' · ') || 'Pièce'}</div>
      </div>
      <div class="room-tile-right">
        ${statusBadge}
        <span class="room-tile-arrow" aria-hidden="true">›</span>
      </div>
    `;
    headBtn.querySelector('.room-tile-name').textContent = entry.room;
    headBtn.addEventListener('click', () => {
      vibrate(8);
      if (state.expandedRooms.has(entry.room)) {
        state.expandedRooms.delete(entry.room);
      } else {
        state.expandedRooms.add(entry.room);
      }
      renderMaisonTab();
    });
    wrap.appendChild(headBtn);

    if (isOpen) {
      const body = document.createElement('div');
      body.className = 'room-accordion-body';

      if (entry.devices.length > 0) {
        const quickRow = document.createElement('div');
        quickRow.className = 'room-quick-btns room-accordion-quick';
        quickRow.innerHTML = `
          <button class="chip-btn chip-sm btn-room-open" type="button">Ouvrir toute la pièce</button>
          <button class="chip-btn chip-sm btn-room-close" type="button">Fermer toute la pièce</button>
        `;
        quickRow.querySelector('.btn-room-open').addEventListener('click', async () => {
          vibrate(14);
          const hasWin = entry.devices.some((d) => d.hasWindow);
          const exec = async () => {
            await home.controlGroup(`room:${entry.room}`, 'open');
            showToast(`Ouverture : ${entry.room}`, 'info', 2000);
          };
          if (hasWin) {
            confirmOpenRoofWindow(`tous les volets de ${entry.room}`, exec);
          } else {
            await exec();
          }
        });
        quickRow.querySelector('.btn-room-close').addEventListener('click', async () => {
          vibrate(14);
          await home.controlGroup(`room:${entry.room}`, 'close');
          showToast(`Fermeture : ${entry.room}`, 'info', 2000);
        });
        body.appendChild(quickRow);

        const grid = document.createElement('div');
        grid.className = 'room-devices-grid';
        for (const dev of entry.devices) {
          grid.appendChild(buildDeviceQuickCard(dev));
        }
        body.appendChild(grid);
      }

      if (entry.heaters.length > 0 || entry.waterHeaters.length > 0) {
        const subC = document.createElement('h4');
        subC.className = 'room-sub-heading';
        subC.textContent = 'Chauffage & Chauffe-eau';
        body.appendChild(subC);

        const cGrid = document.createElement('div');
        cGrid.className = 'room-devices-grid';

        for (const h of entry.heaters) {
          const card = document.createElement('article');
          card.className = 'device-card';
          const modeLabel = (PILOT_WIRE_MODES.find((m) => m.id === h.mode) || { label: h.mode }).label;
          card.innerHTML = `
            <div class="device-card-top">
              <div class="device-title-wrap">
                <button type="button" class="device-name-btn btn-open-heater-fine">${h.name}</button>
              </div>
              <span class="device-pct" style="font-size:0.88rem;">${modeLabel}</span>
            </div>
            <div class="device-controls-row">
              <button type="button" class="dev-act-btn ${h.mode === 'comfort' ? 'active' : ''}" data-qheat="comfort">Confort</button>
              <button type="button" class="dev-act-btn ${h.mode === 'eco' ? 'active' : ''}" data-qheat="eco">Éco</button>
              <button type="button" class="dev-act-btn ${h.mode === 'off' ? 'active' : ''}" data-qheat="off">Arrêt</button>
            </div>
          `;
          card.querySelector('.btn-open-heater-fine').addEventListener('click', () => {
            vibrate(8);
            switchTab('chauffage');
          });
          card.querySelectorAll('[data-qheat]').forEach((b) => {
            b.addEventListener('click', async () => {
              vibrate(12);
              const m = b.dataset.qheat;
              const res = await home.setHeaterMode(h.id, m);
              renderMaisonTab();
              showToast(res.ok ? `${h.name} → ${m}` : (res.error || 'Erreur chauffage'), res.ok ? 'success' : 'error', 2600);
            });
          });
          cGrid.appendChild(card);
        }

        for (const w of entry.waterHeaters) {
          const card = document.createElement('article');
          card.className = 'device-card';
          const isZigbee = w.protocol === 'zigbee';
          card.innerHTML = `
            <div class="device-card-top">
              <div class="device-title-wrap">
                <button type="button" class="device-name-btn btn-open-wh-fine">${w.name}</button>
              </div>
              <span class="device-pct" style="font-size:0.88rem;color:${w.on ? 'var(--sage)' : 'var(--text-muted)'};">${w.on ? 'ACTIF' : 'COUPÉ'}</span>
            </div>
            <div class="device-controls-row">
              <button type="button" class="dev-act-btn ${w.on ? 'active' : ''}" data-qwh="on">Allumer</button>
              <button type="button" class="dev-act-btn ${!w.on ? 'active' : ''}" data-qwh="off">Couper</button>
              <button type="button" class="dev-act-btn boost-btn" data-qwh="boost">Boost 1h</button>
            </div>
          `;
          card.querySelector('.btn-open-wh-fine').addEventListener('click', () => {
            vibrate(8);
            switchTab('chauffage');
          });
          card.querySelector('[data-qwh="on"]').addEventListener('click', async () => {
            vibrate(12);
            const res = await home.setWaterHeaterState(w.id, true);
            renderMaisonTab();
            showToast(res.ok ? `${w.name} → ALLUMÉ` : (res.error || 'Erreur'), res.ok ? 'success' : 'error', 2600);
          });
          card.querySelector('[data-qwh="off"]').addEventListener('click', async () => {
            vibrate(12);
            const res = await home.setWaterHeaterState(w.id, false);
            renderMaisonTab();
            showToast(res.ok ? `${w.name} → COUPÉ` : (res.error || 'Erreur'), res.ok ? 'success' : 'error', 2600);
          });
          card.querySelector('[data-qwh="boost"]').addEventListener('click', async () => {
            vibrate(14);
            await home.boostWaterHeater(w.id, 60);
            renderMaisonTab();
            showToast(`⏱ Boost 1h activé sur ${w.name}`, 'success', 2800);
          });
          cGrid.appendChild(card);
        }

        body.appendChild(cGrid);
      }

      wrap.appendChild(body);
    }

    accList.appendChild(wrap);
  }

  roomsWrap.appendChild(accList);

  renderClimateSection();
  renderWeatherAndWindowAlert();
  updateAerationCountdownUI();
}

function buildDeviceQuickCard(dev) {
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
      </div>
      <div class="device-pct-col">
        <span class="device-pct">${toClosedPct(dev.position)}%</span>
        <button type="button" class="icon-btn btn-edit-dev" title="Renommer / configurer" aria-label="Modifier">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
    </div>
    <div class="mini-shutter-bar">
      <div class="mini-shutter-fill" style="width:${toClosedPct(dev.position)}%"></div>
    </div>
    <div class="device-controls-row">
      <button type="button" class="dev-act-btn btn-dev-open">Ouvrir</button>
      <button type="button" class="dev-act-btn btn-dev-stop">Stop</button>
      <button type="button" class="dev-act-btn btn-dev-close">Fermer</button>
    </div>
    ${dev.hasWindow ? `
      <div class="device-window-sub">
        <div class="device-window-head">
          <span>Fenêtre de toit</span>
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
      const res = await home.controlDevice(dev.id, act, val, { channel: ch });
      const label = act === 'open' ? 'Ouverture' : act === 'close' ? 'Fermeture' : act === 'stop' ? 'Arrêt' : `Position ${val}%`;
      const viaTag = res?.via === '4g' ? ' (4G ✓)' : '';
      showToast(`${label} → ${dev.name}${viaTag}`, 'success', 2400);
    } catch (err) {
      showToast(err?.message || `Erreur commande ${dev.name}`, 'error', 5000);
    }
  };

  card.querySelector('.btn-dev-open').addEventListener('click', () => runDevAction('open'));
  card.querySelector('.btn-dev-stop').addEventListener('click', () => runDevAction('stop'));
  card.querySelector('.btn-dev-close').addEventListener('click', () => runDevAction('close'));

  if (dev.hasWindow) {
    card.querySelector('.btn-win-close').addEventListener('click', () => runDevAction('close', 0, 'window'));
    card.querySelector('.btn-win-vent').addEventListener('click', () => {
      confirmOpenRoofWindow(`« ${dev.name} » (aération 25%)`, () => runDevAction('position', 25, 'window'));
    });
    card.querySelector('.btn-win-open').addEventListener('click', () => {
      confirmOpenRoofWindow(`« ${dev.name} » (ouverture complète)`, () => runDevAction('open', 100, 'window'));
    });
  }

  return card;
}

function renderVoletsTab() {
  const grid = $('volets-cards-grid');
  if (!grid) return;
  const all = home.getDevices();
  const f = state.voletsFilter || 'all';
  const filtered = all.filter((d) => {
    if (f === 'velux') return d.protocol === 'velux_active';
    if (f === 'shutters') return d.protocol !== 'velux_active';
    if (f === 'windows') return Boolean(d.hasWindow);
    return true;
  });

  document.querySelectorAll('[data-volets-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.voletsFilter === f);
  });

  grid.innerHTML = '';
  for (const dev of filtered) {
    grid.appendChild(buildDeviceQuickCard(dev));
  }
}

// ============================================================================
// Mode simplifié Parents (#2)
// ============================================================================
function applyParentMode(enabled, { silent = false } = {}) {
  state.parentMode = Boolean(enabled);
  document.documentElement.classList.toggle('parent-mode', state.parentMode);
  const toggle = $('toggle-parent-mode');
  if (toggle) toggle.checked = state.parentMode;
  try {
    localStorage.setItem(PARENT_MODE_KEY, state.parentMode ? '1' : '0');
  } catch { /* ignore */ }

  if (state.parentMode && state.activeTab !== 'maison') {
    switchTab('maison');
  }
  if (!silent) {
    showToast(
      state.parentMode ? 'Mode simplifié Parents activé' : 'Mode complet restauré',
      'info',
      2400
    );
  }
}

function initParentMode() {
  let saved = false;
  try {
    saved = localStorage.getItem(PARENT_MODE_KEY) === '1';
  } catch { saved = false; }
  applyParentMode(saved, { silent: true });
}

function initHeatProtectSetting() {
  let enabled = true;
  try {
    const raw = localStorage.getItem(HEAT_PROTECT_KEY);
    if (raw === '0') enabled = false;
  } catch { enabled = true; }
  state.heatProtectEnabled = enabled;
  const toggle = $('toggle-heat-protect');
  if (toggle) toggle.checked = enabled;
}

// ============================================================================
// Scènes familiales en 1 clic (#1)
// ============================================================================
function clearAerationTimer() {
  if (state.aerationTimer) {
    clearInterval(state.aerationTimer);
    state.aerationTimer = null;
  }
  state.aerationEndMs = 0;
  updateAerationCountdownUI();
}

function updateAerationCountdownUI() {
  const btn = $('btn-scene-aeration');
  const label = $('scene-aeration-countdown');
  if (!btn || !label) return;
  const remMs = state.aerationEndMs - Date.now();
  if (remMs > 0) {
    const totalSec = Math.ceil(remMs / 1000);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    btn.classList.add('is-active');
    label.textContent = `Fermeture dans ${mm}:${ss}`;
  } else {
    btn.classList.remove('is-active');
    label.textContent = 'Fenêtres à 50%';
  }
}

const SCENES_STORAGE_KEY = 'volet_profalux_scenes_v1';
const DEFAULT_SCENES = [
  { id: 'goodnight', emoji: '🌙', name: 'Bonne nuit', sub: 'Tout fermer + Éco', shutters: 'all:close', windows: 'close', heaters: 'eco', waterHeaters: 'none' },
  { id: 'cinema',    emoji: '🎬', name: 'Cinéma',     sub: 'Salon & Cuisine',   shutters: 'salon_cuisine:close', windows: 'none', heaters: 'none', waterHeaters: 'none' },
  { id: 'leave',     emoji: '🚪', name: 'On part',    sub: 'Fenêtres + Éco',    shutters: 'none', windows: 'close', heaters: 'eco', waterHeaters: 'none' },
  { id: 'aeration',  emoji: '💨', name: 'Aération 15m', sub: 'Volets + fenêtres 50%', shutters: 'none', windows: 'aerate_15', heaters: 'none', waterHeaters: 'none' },
];
let editingScenesMode = false;

function loadScenes() {
  try {
    const raw = localStorage.getItem(SCENES_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch { /* ignore */ }
  return JSON.parse(JSON.stringify(DEFAULT_SCENES));
}

function saveScenes(list) {
  try { localStorage.setItem(SCENES_STORAGE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

function renderScenesGrid() {
  const grid = $('scenes-grid');
  if (!grid) return;
  const scenes = loadScenes();
  grid.innerHTML = '';
  for (const sc of scenes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `scene-btn${editingScenesMode ? ' is-editing' : ''}`;
    btn.dataset.scene = sc.id;
    if (sc.windows === 'aerate_15') btn.id = 'btn-scene-aeration';
    const subId = sc.windows === 'aerate_15' ? ' id="scene-aeration-countdown"' : '';
    btn.innerHTML = `
      <span class="scene-emoji" aria-hidden="true">${sc.emoji || '✨'}</span>
      <span class="scene-text">
        <strong></strong>
        <small${subId}></small>
      </span>
    `;
    btn.querySelector('strong').textContent = editingScenesMode ? `✎ ${sc.name}` : sc.name;
    btn.querySelector('small').textContent = sc.sub || '';
    grid.appendChild(btn);
  }
  updateAerationCountdownUI();
}

function openSceneModal(scene = null) {
  const modal = $('scene-modal');
  if (!modal) return;
  const isNew = !scene;
  $('scene-modal-title').textContent = isNew ? 'Nouveau mode' : `Modifier « ${scene.name} »`;
  $('scene-id-input').value = isNew ? '' : scene.id;
  $('scene-emoji-input').value = isNew ? '✨' : (scene.emoji || '✨');
  $('scene-name-input').value = isNew ? '' : (scene.name || '');
  $('scene-sub-input').value = isNew ? '' : (scene.sub || '');
  $('scene-shutters-select').value = isNew ? 'none' : (scene.shutters || 'none');
  $('scene-windows-select').value = isNew ? 'none' : (scene.windows || 'none');
  $('scene-heaters-select').value = isNew ? 'none' : (scene.heaters || 'none');
  $('scene-wh-select').value = isNew ? 'none' : (scene.waterHeaters || 'none');
  const delBtn = $('btn-delete-scene-modal');
  if (delBtn) delBtn.classList.toggle('hidden', isNew || loadScenes().length <= 1);
  modal.classList.remove('hidden');
}

function closeSceneModal() {
  $('scene-modal')?.classList.add('hidden');
}

function confirmOpenRoofWindow(label, onConfirm) {
  openConfirmModal(
    '🪟 Ouvrir la fenêtre de toit ?',
    `Confirmer l'ouverture de ${label} ? (Protection anti-fausse manip pour éviter le froid ou la pluie.)`,
    onConfirm
  );
}

async function openRoofWindowsSafely(targetPct) {
  // Vérifie d'abord les volets extérieurs des 2 VELUX ouvrants : s'ils sont fermés, on les ouvre avant la fenêtre !
  const winDevs = home.getDevices().filter((d) => d.hasWindow);
  const closedShutters = winDevs.filter((d) => Number(d.position) < 90);
  if (closedShutters.length > 0) {
    showToast('Ouverture des volets VELUX avant aération…', 'info', 2500);
    await Promise.allSettled(closedShutters.map((d) => home.controlDevice(d.id, 'open')));
    await new Promise((r) => setTimeout(r, 1500));
  }
  await home.controlGroup('velux_windows', targetPct >= 100 ? 'open' : 'position', targetPct, { channel: 'window' });
}

async function runScene(sceneId, { confirmed = false } = {}) {
  const scenes = loadScenes();
  const sc = scenes.find((x) => x.id === sceneId);
  if (!sc) return;
  if (editingScenesMode) {
    openSceneModal(sc);
    return;
  }
  if (!confirmed && (sc.windows === 'open' || sc.windows === 'aerate_15')) {
    const desc = sc.windows === 'aerate_15'
      ? `les 2 fenêtres de toit VELUX (mode « ${sc.name} », 15 min)`
      : `les 2 fenêtres de toit VELUX (mode « ${sc.name} »)`;
    confirmOpenRoofWindow(desc, () => runScene(sceneId, { confirmed: true }));
    return;
  }
  vibrate(18);
  const tasks = [];

  if (sc.shutters && sc.shutters !== 'none') {
    const [scope, act] = sc.shutters.split(':');
    if (scope === 'salon_cuisine') {
      const devices = home.getDevices();
      const salon = devices.find((d) => d.id === 'shutter_3' || /salon/i.test(d.name));
      const cuisine = devices.find((d) => d.id === 'shutter_2' || /cuisine/i.test(d.name));
      [salon, cuisine].filter(Boolean).forEach((d) => tasks.push(home.controlDevice(d.id, act)));
    } else {
      tasks.push(home.controlGroup(scope, act));
    }
  }

  if (sc.windows === 'close') {
    clearAerationTimer();
    tasks.push(home.controlGroup('velux_windows', 'close', 0, { channel: 'window' }));
  } else if (sc.windows === 'open') {
    clearAerationTimer();
    tasks.push(openRoofWindowsSafely(100));
  } else if (sc.windows === 'aerate_15') {
    tasks.push(openRoofWindowsSafely(50).then(() => {
      if (state.aerationTimer) clearInterval(state.aerationTimer);
      state.aerationEndMs = Date.now() + 15 * 60 * 1000;
      updateAerationCountdownUI();
      state.aerationTimer = setInterval(async () => {
        if (Date.now() >= state.aerationEndMs) {
          clearAerationTimer();
          await home.controlGroup('velux_windows', 'close', 0, { channel: 'window' });
          showToast('💨 Aération 15 min terminée — fenêtres refermées', 'success', 4200);
        } else {
          updateAerationCountdownUI();
        }
      }, 1000);
    }));
  }

  if (sc.heaters && sc.heaters !== 'none') {
    tasks.push(home.setAllHeatersMode(sc.heaters));
  }

  if (sc.waterHeaters === 'on' || sc.waterHeaters === 'off') {
    const turnOn = sc.waterHeaters === 'on';
    const whs = home.getClimateState().waterHeaters || [];
    whs.forEach((w) => tasks.push(home.setWaterHeaterState(w.id, turnOn)));
  }

  await Promise.allSettled(tasks);
  renderClimateSection();
  showToast(`${sc.emoji || '✨'} ${sc.name} exécuté`, 'success', 3200);
}

// ============================================================================
// Météo Cruseilles + Protection chaleur ≥ 29°C (#8) + Alerte Pluie (#10)
// ============================================================================
function weatherCodeToEmoji(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return '☀️';
  if (c === 0) return '☀️';
  if (c <= 3) return '⛅';
  if (c === 45 || c === 48) return '🌫️';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return '🌧️';
  if ((c >= 71 && c <= 77) || (c >= 85 && c <= 86)) return '❄️';
  if (c >= 95) return '⛈️';
  return '🌤️';
}

function sendSystemNotification(title, body) {
  try {
    if (typeof window !== 'undefined' && window.AndroidRelay && typeof window.AndroidRelay.notify === 'function') {
      window.AndroidRelay.notify(String(title), String(body));
      return;
    }
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') {
        new Notification(title, { body });
      } else if (Notification.permission === 'default') {
        Notification.requestPermission().then((perm) => {
          if (perm === 'granted') new Notification(title, { body });
        }).catch(() => {});
      }
    }
  } catch { /* ignore */ }
}

function renderWeatherAndWindowAlert() {
  const iconEl = $('weather-pill-icon');
  const textEl = $('weather-pill-text');
  if (iconEl && textEl) {
    if (state.weather && Number.isFinite(state.weather.temp)) {
      iconEl.textContent = weatherCodeToEmoji(state.weather.weatherCode);
      const t = Math.round(state.weather.temp);
      textEl.textContent = `Cruseilles · ${t}°C${state.weather.isRaining ? ' · Pluie' : ''}`;
    } else {
      iconEl.textContent = '☀️';
      textEl.textContent = 'Cruseilles · --°C';
    }
  }

  // Badge protection chaleur du jour
  const heatBadge = $('heat-protect-badge');
  if (heatBadge) {
    const todayStr = new Date().toISOString().slice(0, 10);
    let triggeredToday = false;
    try { triggeredToday = localStorage.getItem(HEAT_PROTECT_LAST_DAY_KEY) === todayStr; } catch { /* ignore */ }
    heatBadge.classList.toggle('hidden', !triggeredToday);
  }

  // Bandeau Alerte Fenêtre ouverte & Pluie (#10)
  const banner = $('window-rain-alert');
  const alertIcon = $('window-rain-alert-icon');
  const alertBody = $('window-rain-alert-body');
  if (!banner || !alertIcon || !alertBody) return;

  const openWindows = home.getDevices().filter((d) => d.hasWindow && (Number(d.windowPosition) || 0) > 0);
  if (openWindows.length === 0) {
    banner.classList.add('hidden');
    return;
  }

  const names = openWindows.map((d) => d.name).join(', ');
  const isRaining = Boolean(state.weather?.isRaining);
  banner.classList.remove('hidden');
  banner.classList.toggle('alert-danger', isRaining);
  banner.classList.toggle('alert-warning', !isRaining);

  if (isRaining) {
    alertIcon.textContent = '🌧️';
    alertBody.innerHTML = `<strong>Alerte Pluie à Cruseilles !</strong> Fenêtre(s) ouverte(s) : ${names}.`;
    const now = Date.now();
    if (now - state.lastRainAlertMs > 15 * 60 * 1000) {
      state.lastRainAlertMs = now;
      sendSystemNotification(
        '🌧️ Pluie à Cruseilles !',
        `Fenêtre(s) VELUX ouverte(s) : ${names}. Fermez-les rapidement !`
      );
    }
  } else {
    alertIcon.textContent = '🪟';
    alertBody.innerHTML = `<strong>${openWindows.length} fenêtre(s) de toit ouverte(s)</strong> — ${names}.`;
  }
}

async function checkSummerHeatProtection() {
  if (!state.heatProtectEnabled || !state.weather) return;
  const temp = Number(state.weather.temp);
  const hour = new Date().getHours();
  if (!Number.isFinite(temp) || temp < 29 || hour < 11 || hour >= 18) return;

  const todayStr = new Date().toISOString().slice(0, 10);
  try {
    if (localStorage.getItem(HEAT_PROTECT_LAST_DAY_KEY) === todayStr) return;
    localStorage.setItem(HEAT_PROTECT_LAST_DAY_KEY, todayStr);
  } catch { /* ignore */ }

  await home.controlGroup('velux', 'position', 25);
  renderWeatherAndWindowAlert();
  showToast(
    `☀️ Protection chaleur (${Math.round(temp)}°C à Cruseilles) : VELUX baissés aux 3/4 (75% fermé)`,
    'warn',
    5500
  );
}

async function refreshCruseillesWeather() {
  try {
    const raw = await home._getCloudText4G(CRUSEILLES_WEATHER_URL);
    if (!raw) return;
    const data = JSON.parse(raw);
    const cur = data?.current;
    if (!cur) return;
    const temp = Number(cur.temperature_2m);
    const rain = Number(cur.rain) || 0;
    const precipitation = Number(cur.precipitation) || 0;
    const weatherCode = Number(cur.weather_code) || 0;
    state.weather = {
      temp,
      rain,
      precipitation,
      weatherCode,
      isRaining: rain > 0 || precipitation > 0 || weatherCode >= 51,
      updatedAt: Date.now(),
    };
    renderWeatherAndWindowAlert();
    await checkSummerHeatProtection();
  } catch {
    // Météo indisponible (hors-ligne) : on garde l'état précédent
  }
}

function startWeatherLoop() {
  if (state.weatherTimer) clearInterval(state.weatherTimer);
  refreshCruseillesWeather();
  state.weatherTimer = setInterval(refreshCruseillesWeather, 10 * 60 * 1000);
}

function openClimateEditModal(kind, item) {
  const modal = $('climate-edit-modal');
  if (!modal || !item) return;
  modal.dataset.kind = kind;
  modal.dataset.itemId = item.id;
  const isZigbee = kind === 'heater' || item.protocol === 'zigbee';
  $('climate-modal-title').textContent = kind === 'heater' ? 'Modifier le radiateur' : 'Modifier le chauffe-eau';
  $('input-climate-name').value = item.name || '';
  $('input-climate-room').value = item.room || '';
  $('label-climate-addr').textContent = isZigbee
    ? 'Adresse courte Zigbee (ex: 0x1234)'
    : 'Adresse IP locale Shelly (ex: http://192.168.1.51)';
  $('input-climate-addr').placeholder = isZigbee ? '0x1234' : 'http://192.168.1.51';
  $('input-climate-addr').value = isZigbee ? (item.addr || '') : (item.host || '');

  const dl = $('climate-rooms-datalist');
  if (dl) {
    const rooms = [...new Set([
      ...home.getDevices().map((d) => d.room),
      ...(home.getClimateState().heaters || []).map((h) => h.room),
      ...(home.getClimateState().waterHeaters || []).map((w) => w.room),
      'Pièce principale', 'Chambre 1', 'SDB', 'Ancien Bureau', 'Pièce du Fond', 'Étage', 'RDC',
    ].filter(Boolean))];
    dl.innerHTML = rooms.map((r) => `<option value="${r.replace(/"/g, '&quot;')}"></option>`).join('');
  }
  modal.classList.remove('hidden');
}

function closeClimateEditModal() {
  $('climate-edit-modal')?.classList.add('hidden');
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
    const isTowel = h.id === 'heat_towel' || /serviette/i.test(h.name || '');
    const boostRemMin = h.boostUntil && h.boostUntil > Date.now()
      ? Math.ceil((h.boostUntil - Date.now()) / 60000)
      : 0;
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
        ${isTowel ? `
          <button class="chip-btn chip-sm boost-btn ${boostRemMin > 0 ? 'is-running' : ''}" type="button"
            data-heater-boost="${h.id}">🔥 30 min${boostRemMin > 0 ? ` (${boostRemMin}m)` : ''}</button>
        ` : ''}
      </div>
    `;
    heatGrid.appendChild(card);
  }

  waterGrid.innerHTML = '';
  for (const w of climate.waterHeaters) {
    const card = document.createElement('div');
    card.className = 'device-card';
    const boostRemMin = w.boostUntil && w.boostUntil > Date.now()
      ? Math.ceil((w.boostUntil - Date.now()) / 60000)
      : 0;
    const isZigbee = w.protocol === 'zigbee';
    card.innerHTML = `
      <div class="device-card-top">
        <div class="device-title-wrap">
          <div class="device-name-btn" style="cursor:default;">${w.name}</div>
          <div class="device-badges">
            <span class="proto-badge ${isZigbee ? 'is-esp32' : 'is-velux'}">${isZigbee ? 'Sonoff Zigbee' : 'Shelly Wi-Fi'}</span>
            <span class="proto-badge">${isZigbee ? (w.addr || 'À appairer') : (w.host || 'IP à régler')}</span>
          </div>
        </div>
        <div class="device-pct-col">
          <span class="device-pct" style="font-size:0.9rem;color:${w.on ? '#16a34a' : '#64748b'};">${w.on ? 'ACTIF' : 'COUPÉ'}</span>
          <button type="button" class="icon-btn" title="${isZigbee ? 'Configurer adresse Zigbee' : 'Configurer IP Shelly'}" data-edit-wh="${w.id}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      </div>
      <div class="device-controls-row" style="margin-top:8px;">
        <button type="button" class="dev-act-btn ${w.on ? 'active' : ''}" data-wh-id="${w.id}" data-wh-on="true">Allumer (ON)</button>
        <button type="button" class="dev-act-btn ${!w.on ? 'active' : ''}" data-wh-id="${w.id}" data-wh-on="false">Couper (OFF)</button>
        <button type="button" class="dev-act-btn boost-btn ${boostRemMin > 0 ? 'is-running' : ''}" data-wh-boost="${w.id}">⏱ Boost 1h${boostRemMin > 0 ? ` (${boostRemMin}m)` : ''}</button>
      </div>
    `;
    waterGrid.appendChild(card);
  }

  renderHeaterSchedules();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let hModalSelectedTargets = new Set();
let hModalItemModes = {};
let hModalSelectedDays = new Set([1, 2, 3, 4, 5]);
let hModalFilterType = 'all';
let hModalFilterRoom = 'all';

function normalizeHeaterDays(days) {
  if (Array.isArray(days) && days.length > 0) {
    return days.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6);
  }
  const s = String(days || 'everyday');
  if (s === 'everyday') return [0, 1, 2, 3, 4, 5, 6];
  if (s === 'weekdays') return [1, 2, 3, 4, 5];
  if (s === 'weekend') return [0, 6];
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 6 ? [n] : [0, 1, 2, 3, 4, 5, 6];
}

function formatHeaterDaysLabel(days) {
  const arr = normalizeHeaterDays(days);
  if (arr.length === 7) return 'Tous les jours';
  const sorted = [...arr].sort((a, b) => a - b);
  if (sorted.join(',') === '1,2,3,4,5') return 'Semaine (Lu–Ve)';
  if (sorted.join(',') === '0,6') return 'Week-end (Sa–Di)';
  return DISPLAY_DAY_ORDER.filter((d) => arr.includes(d)).map((d) => DAYS_FR[d]).join(' · ');
}

function isTowelHeater(h) {
  const id = String(h?.id || '').toLowerCase();
  const name = String(h?.name || '').toLowerCase();
  return id.includes('towel') || name.includes('serviette');
}

function getFilteredHeatersForModal() {
  const heaters = home.getClimateState().heaters;
  return heaters.filter((h) => {
    if (hModalFilterType === 'radiators' && isTowelHeater(h)) return false;
    if (hModalFilterType === 'towel' && !isTowelHeater(h)) return false;
    if (hModalFilterRoom !== 'all' && (h.room || 'Maison').toLowerCase() !== hModalFilterRoom.toLowerCase()) return false;
    return true;
  });
}

function syncHeaterRuleTargetsPickerUI() {
  const heaters = home.getClimateState().heaters;
  const defaultMode = $('hrule-mode')?.value || 'comfort';
  const listEl = $('hrule-targets-list');
  const sumEl = $('hrule-targets-summary');
  if (listEl) {
    for (const row of listEl.querySelectorAll('.target-check-item')) {
      const cb = row.querySelector('input[type="checkbox"]');
      const pills = row.querySelector('.target-action-pills');
      const checked = cb && hModalSelectedTargets.has(cb.value);
      if (cb) cb.checked = checked;
      row.classList.toggle('is-checked', Boolean(checked));
      if (pills) {
        pills.classList.toggle('hidden', !checked);
        const effMode = hModalItemModes[cb.value] || defaultMode;
        pills.querySelectorAll('.target-pill-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.hpmode === effMode);
        });
      }
    }
  }
  const roomsRow = $('hrule-targets-rooms');
  if (roomsRow) {
    for (const btn of roomsRow.querySelectorAll('[data-htfilter-room]')) {
      btn.classList.toggle('active', btn.dataset.htfilterRoom.toLowerCase() === hModalFilterRoom.toLowerCase());
    }
  }
  const typesRow = $('hrule-targets-types');
  if (typesRow) {
    for (const btn of typesRow.querySelectorAll('[data-htfilter-type]')) {
      btn.classList.toggle('active', btn.dataset.htfilterType === hModalFilterType);
    }
  }
  if (sumEl) {
    const n = hModalSelectedTargets.size;
    if (n === 0) sumEl.textContent = 'Aucun sélectionné';
    else if (n === heaters.length) sumEl.textContent = `Tous (${n})`;
    else sumEl.textContent = `${n} sélectionné${n > 1 ? 's' : ''}`;
  }
}

function renderHeaterRuleChecklist() {
  const listEl = $('hrule-targets-list');
  if (!listEl) return;
  const visible = getFilteredHeatersForModal();
  listEl.innerHTML = '';
  if (visible.length === 0) {
    listEl.innerHTML = '<p class="toggle-desc" style="margin:6px 4px;">Aucun appareil pour ce filtre.</p>';
    syncHeaterRuleTargetsPickerUI();
    return;
  }

  const quickModes = [
    { id: 'comfort', label: 'Confort' },
    { id: 'eco', label: 'Éco' },
    { id: 'frost', label: 'Hors-gel' },
    { id: 'off', label: 'Arrêt' },
  ];

  for (const h of visible) {
    const row = document.createElement('div');
    row.className = 'target-check-item';
    const pillsHtml = quickModes
      .map((m) => `<button type="button" class="target-pill-btn" data-hpmode="${m.id}">${m.label}</button>`)
      .join('');
    row.innerHTML = `
      <label class="target-check-label">
        <input type="checkbox" value="${escapeHtml(h.id)}">
        <span class="target-check-name"></span>
        <span class="target-check-room"></span>
      </label>
      <div class="target-action-pills" role="group" aria-label="Mode">${pillsHtml}</div>
    `;
    row.querySelector('.target-check-name').textContent = h.name;
    row.querySelector('.target-check-room').textContent = h.room || '';
    row.querySelector('.target-action-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('.target-pill-btn');
      if (!btn) return;
      hModalItemModes[h.id] = btn.dataset.hpmode;
      syncHeaterRuleTargetsPickerUI();
    });
    row.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) {
        hModalSelectedTargets.add(h.id);
      } else {
        hModalSelectedTargets.delete(h.id);
        delete hModalItemModes[h.id];
      }
      syncHeaterRuleTargetsPickerUI();
    });
    listEl.appendChild(row);
  }
  syncHeaterRuleTargetsPickerUI();
}

function buildHeaterRuleTargetsPicker() {
  const heaters = home.getClimateState().heaters;
  const roomsRow = $('hrule-targets-rooms');
  if (!roomsRow) return;

  hModalFilterType = 'all';
  hModalFilterRoom = 'all';

  const rooms = [...new Set(heaters.map((h) => (h.room || 'Maison').trim()))];
  roomsRow.innerHTML =
    `<button type="button" class="chip-btn chip-sm active" data-htfilter-room="all">Toutes</button>` +
    rooms.map((r) => `<button type="button" class="chip-btn chip-sm" data-htfilter-room="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('');

  const typesRow = $('hrule-targets-types');
  if (typesRow && !typesRow.dataset.bound) {
    typesRow.dataset.bound = '1';
    typesRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-htfilter-type]');
      if (!btn) return;
      hModalFilterType = btn.dataset.htfilterType;
      renderHeaterRuleChecklist();
    });
  }

  if (!roomsRow.dataset.bound) {
    roomsRow.dataset.bound = '1';
    roomsRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-htfilter-room]');
      if (!btn) return;
      hModalFilterRoom = btn.dataset.htfilterRoom;
      renderHeaterRuleChecklist();
    });
  }

  const checkVisBtn = $('btn-hrule-check-visible');
  if (checkVisBtn && !checkVisBtn.dataset.bound) {
    checkVisBtn.dataset.bound = '1';
    checkVisBtn.addEventListener('click', () => {
      for (const h of getFilteredHeatersForModal()) hModalSelectedTargets.add(h.id);
      syncHeaterRuleTargetsPickerUI();
    });
  }

  const uncheckBtn = $('btn-hrule-uncheck-all');
  if (uncheckBtn && !uncheckBtn.dataset.bound) {
    uncheckBtn.dataset.bound = '1';
    uncheckBtn.addEventListener('click', () => {
      hModalSelectedTargets.clear();
      hModalItemModes = {};
      syncHeaterRuleTargetsPickerUI();
    });
  }

  const modeSel = $('hrule-mode');
  if (modeSel && !modeSel.dataset.bound) {
    modeSel.dataset.bound = '1';
    modeSel.addEventListener('change', () => syncHeaterRuleTargetsPickerUI());
  }

  renderHeaterRuleChecklist();
}

function syncHeaterDaysButtons() {
  const wrap = $('hrule-days-selector');
  if (!wrap) return;
  for (const btn of wrap.querySelectorAll('[data-hday]')) {
    const d = Number(btn.dataset.hday);
    btn.classList.toggle('active', hModalSelectedDays.has(d));
  }
}

function openHeaterRuleModal(item = null) {
  const isEdit = Boolean(item);
  const heaters = home.getClimateState().heaters;
  $('hrule-modal-title').textContent = isEdit ? 'Modifier le créneau chauffage' : 'Nouveau créneau chauffage';
  $('hrule-id').value = isEdit ? item.id : '';
  $('hrule-name').value = isEdit ? (item.name || '') : '';
  $('hrule-time').value = isEdit ? (item.time || '07:00') : '07:00';
  $('hrule-mode').value = isEdit ? (item.mode || 'comfort') : 'comfort';

  if (isEdit && Array.isArray(item.targets) && item.targets.length > 0) {
    hModalSelectedTargets = new Set(item.targets);
  } else if (isEdit && item.heaterId && item.heaterId !== 'all') {
    hModalSelectedTargets = new Set([item.heaterId]);
  } else {
    hModalSelectedTargets = new Set(heaters.map((h) => h.id));
  }
  hModalItemModes = isEdit && item.itemModes && typeof item.itemModes === 'object'
    ? { ...item.itemModes }
    : {};
  hModalSelectedDays = new Set(isEdit ? normalizeHeaterDays(item.days) : [1, 2, 3, 4, 5]);

  $('btn-delete-hrule-modal')?.classList.toggle('hidden', !isEdit);
  buildHeaterRuleTargetsPicker();
  syncHeaterDaysButtons();
  $('heater-rule-modal')?.classList.remove('hidden');
}

function closeHeaterRuleModal() {
  $('heater-rule-modal')?.classList.add('hidden');
}

function renderHeaterSchedules() {
  const listEl = $('heater-schedules-list');
  if (!listEl) return;

  const heaters = home.getClimateState().heaters;
  const schedules = home.getHeaterSchedules();
  listEl.innerHTML = '';
  if (!schedules.length) {
    listEl.innerHTML = '<p class="toggle-desc" style="margin:4px 0;">Aucun créneau chauffage programmé pour le moment.</p>';
    return;
  }

  for (const item of schedules) {
    const row = document.createElement('div');
    row.className = `heater-schedule-item${item.enabled === false ? ' is-disabled' : ''}`;
    const mLabel = (m) => PILOT_WIRE_MODES.find((x) => x.id === m)?.label || m;
    const dLabel = formatHeaterDaysLabel(item.days);

    const targets = Array.isArray(item.targets) && item.targets.length > 0
      ? item.targets
      : (item.heaterId && item.heaterId !== 'all' ? [item.heaterId] : heaters.map((h) => h.id));
    const itemModes = item.itemModes && typeof item.itemModes === 'object' ? item.itemModes : {};
    const hasCustomModes = Object.keys(itemModes).some((k) => targets.includes(k) && itemModes[k] && itemModes[k] !== item.mode);

    let summaryText = '';
    if (!hasCustomModes && targets.length === heaters.length) {
      summaryText = `Tous les radiateurs → ${mLabel(item.mode || 'comfort')}`;
    } else if (hasCustomModes) {
      summaryText = targets
        .map((tid) => {
          const h = heaters.find((x) => x.id === tid);
          const shortName = (h?.name || tid).replace(/^Radiateur\s+/i, '');
          return `${shortName} → ${mLabel(itemModes[tid] || item.mode || 'comfort')}`;
        })
        .join(' · ');
    } else {
      const names = targets
        .map((tid) => (heaters.find((x) => x.id === tid)?.name || tid).replace(/^Radiateur\s+/i, ''))
        .join(', ');
      summaryText = `${names} → ${mLabel(item.mode || 'comfort')}`;
    }

    const titleText = (item.name || '').trim() || `Chauffage ${mLabel(item.mode || 'comfort')}`;

    row.innerHTML = `
      <div class="heater-schedule-info" style="flex-direction:column;align-items:flex-start;gap:4px;min-width:0;flex:1;">
        <strong class="heater-schedule-name" style="font-size:0.95rem;color:var(--text);"></strong>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="heater-schedule-time">${escapeHtml(item.time || '07:00')}</span>
          <span class="proto-badge">${escapeHtml(dLabel)}</span>
        </div>
        <div class="toggle-desc heater-schedule-summary" style="font-size:0.82rem;"></div>
      </div>
      <div class="heater-schedule-actions">
        <button type="button" class="icon-btn" title="Modifier ce créneau" data-hs-edit="${escapeHtml(item.id)}">✎</button>
        <label class="switch" aria-label="Activer le créneau chauffage">
          <input type="checkbox" data-hs-toggle="${escapeHtml(item.id)}" ${item.enabled !== false ? 'checked' : ''}>
          <span class="switch-slider"></span>
        </label>
        <button type="button" class="icon-btn" title="Supprimer ce créneau" data-hs-del="${escapeHtml(item.id)}">✕</button>
      </div>
    `;
    row.querySelector('.heater-schedule-name').textContent = titleText;
    row.querySelector('.heater-schedule-summary').textContent = summaryText;
    listEl.appendChild(row);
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
  if ($('input-velux-pc-bridge')) $('input-velux-pc-bridge').value = v.pcBridgeUrl || 'http://192.168.1.100:8765';
  if ($('input-auto-export-home')) $('input-auto-export-home').checked = home.isAutoExportEnabled();

  const op = home.getOpenProfaluxConfig();
  if ($('input-openprofalux-host')) $('input-openprofalux-host').value = op.host || 'http://192.168.1.50';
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

function getAllSchedulableItems() {
  const devices = home.getDevices().map((d) => ({
    id: d.id,
    name: d.name,
    room: d.room || 'Maison',
    type: d.protocol === 'velux_active' ? 'velux' : 'shutter',
    group: d.protocol === 'velux_active' ? 'VELUX' : 'Volets roulants',
  }));
  const climate = home.getClimateState();
  const heaters = (climate.heaters || []).map((h) => ({
    id: h.id,
    name: h.name,
    room: h.room || 'Chauffage',
    type: 'heater',
    group: 'Radiateurs & Sèche-serviette',
  }));
  return [...devices, ...heaters];
}

function resolveInitialTargetIds(rule) {
  const all = getAllSchedulableItems();
  if (Array.isArray(rule?.targets) && rule.targets.length > 0) {
    return new Set(rule.targets);
  }
  const t = rule?.target || 'all';
  if (t === 'all') return new Set(all.filter((i) => i.type !== 'heater').map((i) => i.id));
  if (t === 'velux') return new Set(all.filter((i) => i.type === 'velux').map((i) => i.id));
  if (t === 'shutters') return new Set(all.filter((i) => i.type === 'shutter').map((i) => i.id));
  if (t.startsWith('room:')) {
    const r = t.slice(5).toLowerCase();
    return new Set(all.filter((i) => i.room.toLowerCase() === r).map((i) => i.id));
  }
  const single = all.find((i) => i.id === t);
  if (single) return new Set([single.id]);
  return new Set(all.filter((i) => i.type !== 'heater').map((i) => i.id));
}

function formatRuleTargetsLabel(rule) {
  const all = getAllSchedulableItems();
  if (Array.isArray(rule?.targets) && rule.targets.length > 0) {
    const set = new Set(rule.targets);
    const chosen = all.filter((i) => set.has(i.id));
    if (chosen.length === 0) return 'Aucun équipement';
    const hasCustomMix = rule.itemActions && Object.keys(rule.itemActions).length > 0;
    const nonHeaters = all.filter((i) => i.type !== 'heater');
    if (!hasCustomMix) {
      if (chosen.length === all.length) return 'Toute la maison';
      if (chosen.length === nonHeaters.length && chosen.every((i) => i.type !== 'heater')) return 'Tous les volets & VELUX';
      const veluxAll = all.filter((i) => i.type === 'velux');
      if (chosen.length === veluxAll.length && chosen.every((i) => i.type === 'velux')) return 'Tous les VELUX';
      const shutAll = all.filter((i) => i.type === 'shutter');
      if (chosen.length === shutAll.length && chosen.every((i) => i.type === 'shutter')) return 'Volets roulants';
      const heatAll = all.filter((i) => i.type === 'heater');
      if (chosen.length === heatAll.length && chosen.every((i) => i.type === 'heater')) return 'Tous les radiateurs';
    }
    if (chosen.length <= 2) return chosen.map((i) => i.name).join(' + ');
    return `${chosen[0].name} + ${chosen.length - 1} autres`;
  }
  return home.getTargetLabel(rule?.target || 'all');
}

let modalSelectedTargets = new Set();
let modalItemActions = {};
let modalFilterType = 'all';
let modalFilterRoom = 'all';

function getFilteredShuttersForModal() {
  return getAllSchedulableItems().filter((i) => {
    if (i.type === 'heater') return false; // Les radiateurs ont leur propre section séparée
    if (modalFilterType !== 'all' && i.type !== modalFilterType) return false;
    if (modalFilterRoom !== 'all' && (i.room || '').toLowerCase() !== modalFilterRoom.toLowerCase()) return false;
    return true;
  });
}

function getCurrentModalDefaultAction() {
  const activeBtn = document.querySelector('#rule-action-group .pill-radio.active');
  const act = activeBtn?.dataset?.action || 'open';
  return act === 'position' ? 'half' : act;
}

function syncRuleTargetsPickerUI() {
  const countEl = $('rule-targets-count');
  if (countEl) {
    countEl.textContent = modalSelectedTargets.size === 0
      ? 'Aucun'
      : `${modalSelectedTargets.size} sélectionné${modalSelectedTargets.size > 1 ? 's' : ''}`;
  }
  const defAct = getCurrentModalDefaultAction();
  document.querySelectorAll('#rule-targets-checklist .target-check-item').forEach((row) => {
    const cb = row.querySelector('input[type="checkbox"]');
    const pills = row.querySelector('.target-action-pills');
    if (!cb) return;
    cb.checked = modalSelectedTargets.has(cb.value);
    row.classList.toggle('is-checked', cb.checked);
    if (pills) {
      pills.classList.toggle('hidden', !cb.checked);
      const effAct = modalItemActions[cb.value] || defAct;
      pills.querySelectorAll('.target-pill-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.tpact === effAct);
      });
    }
  });
  document.querySelectorAll('#rule-targets-types [data-tfilter-type]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tfilterType === modalFilterType);
  });
  document.querySelectorAll('#rule-targets-rooms [data-tfilter-room]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tfilterRoom.toLowerCase() === modalFilterRoom.toLowerCase());
  });
  const hidden = $('rule-target');
  if (hidden) {
    hidden.value = modalSelectedTargets.size === 1 ? [...modalSelectedTargets][0] : 'all';
  }
}

function renderRuleTargetsChecklist() {
  const listEl = $('rule-targets-checklist');
  if (!listEl) return;
  const visible = getFilteredShuttersForModal();
  listEl.innerHTML = '';
  if (visible.length === 0) {
    listEl.innerHTML = '<p class="toggle-desc" style="margin:6px 4px;">Aucun équipement pour ce filtre.</p>';
    syncRuleTargetsPickerUI();
    return;
  }

  const groups = ['VELUX', 'Volets roulants'];
  for (const g of groups) {
    const items = visible.filter((i) => i.group === g);
    if (items.length === 0) continue;
    const gTitle = document.createElement('div');
    gTitle.className = 'targets-group-title';
    gTitle.textContent = g;
    listEl.appendChild(gTitle);

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'target-check-item';
      row.innerHTML = `
        <label class="target-check-label">
          <input type="checkbox" value="${escapeHtml(item.id)}">
          <span class="target-check-name"></span>
        </label>
        <div class="target-action-pills" role="group" aria-label="Action">
          <button type="button" class="target-pill-btn" data-tpact="open">Ouvrir</button>
          <button type="button" class="target-pill-btn" data-tpact="close">Fermer</button>
          <button type="button" class="target-pill-btn" data-tpact="half">50%</button>
        </div>
      `;
      row.querySelector('.target-check-name').textContent = item.name;
      row.querySelector('.target-action-pills').addEventListener('click', (e) => {
        const btn = e.target.closest('.target-pill-btn');
        if (!btn) return;
        const chosen = btn.dataset.tpact;
        if (chosen === getCurrentModalDefaultAction()) delete modalItemActions[item.id];
        else modalItemActions[item.id] = chosen;
        syncRuleTargetsPickerUI();
      });
      row.querySelector('input').addEventListener('change', (e) => {
        if (e.target.checked) {
          modalSelectedTargets.add(item.id);
        } else {
          modalSelectedTargets.delete(item.id);
          delete modalItemActions[item.id];
        }
        syncRuleTargetsPickerUI();
      });
      listEl.appendChild(row);
    }
  }
  syncRuleTargetsPickerUI();
}

function populateRuleTargetSelect(ruleOrTarget = 'all') {
  const ruleObj = typeof ruleOrTarget === 'string' ? { target: ruleOrTarget } : (ruleOrTarget || {});
  const onlyShutters = getAllSchedulableItems().filter((i) => i.type !== 'heater');
  const validIds = new Set(onlyShutters.map((i) => i.id));
  modalSelectedTargets = new Set([...resolveInitialTargetIds(ruleObj)].filter((id) => validIds.has(id)));
  modalItemActions = { ...(ruleObj.itemActions || {}) };
  modalFilterType = 'all';
  modalFilterRoom = 'all';

  const roomsRow = $('rule-targets-rooms');
  if (!roomsRow) return;

  const uniqueRooms = [...new Set(onlyShutters.map((i) => i.room).filter(Boolean))];
  roomsRow.innerHTML =
    `<button type="button" class="chip-btn chip-sm active" data-tfilter-room="all">Toutes</button>` +
    uniqueRooms.map((r) => `<button type="button" class="chip-btn chip-sm" data-tfilter-room="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('');

  const typesRow = $('rule-targets-types');
  if (typesRow && !typesRow.dataset.bound) {
    typesRow.dataset.bound = '1';
    typesRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tfilter-type]');
      if (!btn) return;
      modalFilterType = btn.dataset.tfilterType;
      renderRuleTargetsChecklist();
    });
  }

  if (!roomsRow.dataset.bound) {
    roomsRow.dataset.bound = '1';
    roomsRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tfilter-room]');
      if (!btn) return;
      modalFilterRoom = btn.dataset.tfilterRoom;
      renderRuleTargetsChecklist();
    });
  }

  const checkVisBtn = $('btn-rule-check-visible');
  if (checkVisBtn && !checkVisBtn.dataset.bound) {
    checkVisBtn.dataset.bound = '1';
    checkVisBtn.addEventListener('click', () => {
      for (const it of getFilteredShuttersForModal()) modalSelectedTargets.add(it.id);
      syncRuleTargetsPickerUI();
    });
  }

  const uncheckBtn = $('btn-rule-uncheck-all');
  if (uncheckBtn && !uncheckBtn.dataset.bound) {
    uncheckBtn.dataset.bound = '1';
    uncheckBtn.addEventListener('click', () => {
      modalSelectedTargets.clear();
      modalItemActions = {};
      syncRuleTargetsPickerUI();
    });
  }

  const actGroup = $('rule-action-group');
  if (actGroup && !actGroup.dataset.syncBound) {
    actGroup.dataset.syncBound = '1';
    actGroup.addEventListener('click', () => setTimeout(() => syncRuleTargetsPickerUI(), 0));
  }

  renderRuleTargetsChecklist();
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
  const vacDateInput = $('input-vacation-return-date');
  if (vacDateInput) {
    vacDateInput.value = home.getVacationConfig().returnDate || '';
  }
  renderHeaterSchedules();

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
      const targetLabel = formatRuleTargetsLabel(rule);

      card.innerHTML = `
        <div class="rule-main">
          <div class="rule-name"></div>
          <div class="rule-top">
            <span class="rule-time">${evaluated.timeStr}</span>
            <div class="rule-badges">
              <span class="tag ${actionTagClass}">${actionShort}</span>
              <span class="tag ${triggerClass}">${triggerTag}</span>
              <span class="tag">${targetLabel}</span>
              ${clampedHtml}
            </div>
          </div>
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

  const cleanItemActions = {};
  for (const id of modalSelectedTargets) {
    if (modalItemActions[id]) cleanItemActions[id] = modalItemActions[id];
  }
  return {
    id: $('rule-id').value || createEmptyRule().id,
    name: $('rule-name').value.trim(),
    target: $('rule-target')?.value || 'all',
    targets: [...modalSelectedTargets],
    itemActions: cleanItemActions,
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
  populateRuleTargetSelect(data);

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
  if (newStatus.solar && newStatus.solar.city) {
    const locChanged =
      state.config.city !== newStatus.solar.city ||
      Math.abs(Number(state.config.latitude) - Number(newStatus.solar.latitude)) > 0.001 ||
      Math.abs(Number(state.config.longitude) - Number(newStatus.solar.longitude)) > 0.001;
    if (locChanged) {
      state.config.city = newStatus.solar.city;
      state.config.latitude = Number(newStatus.solar.latitude) || 46.0342;
      state.config.longitude = Number(newStatus.solar.longitude) || 6.1072;
      if (state.activeTab === 'reglages') renderSettingsTab();
      if (state.activeTab === 'horaires') renderSchedulesTab();
    }
  }
  home.syncFromEspStatus(newStatus);
  renderRxRemoteStatus(newStatus?.lastRxRemote);
  renderConnectionIndicators();
  if (state.activeTab === 'maison') renderMaisonTab();
  if (state.activeTab === 'volets') renderVoletsTab();
  if (state.activeTab === 'chauffage') renderClimateSection();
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

function renderRxRemoteStatus(rx) {
  const el = $('rx-remote-status');
  if (!el) return;
  if (rx && rx.serial) {
    const cmdFr = rx.cmd === 'up' ? 'Monter' : rx.cmd === 'down' ? 'Descendre' : 'Stop';
    el.innerHTML = `Dernière télécommande entendue : <strong>${rx.serial}</strong> (${cmdFr}, il y a ${rx.ageSec ?? 0}s) — clique sur le volet correspondant :`;
  } else {
    el.textContent = "Appuie sur un bouton d'une télécommande murale Profalux, puis associe-la au bon volet :";
  }
}

function startPollingLoop() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  let tick = 0;
  let last4gSyncMs = 0;
  state.pollTimer = setInterval(async () => {
    tick++;
    const conn = api.getConnection();
    if (conn.simulationMode) {
      const st = await api.getStatus();
      handleStatusUpdate(st);
      return;
    }

    // En mode réel, polling fluide (1.5s Wi-Fi : ESP32 + VELUX en parallèle ; 4s en 4G)
    try {
      const [st] = await Promise.all([
        api.getStatus(),
        home.syncVeluxLivePositions().catch(() => false),
      ]);
      handleStatusUpdate(st);
    } catch {
      const wasOnline = state.online;
      if (state.online) {
        state.online = false;
        renderConnectionIndicators();
        renderDeviceStats();
      }
      const now = Date.now();
      if (wasOnline || (now - last4gSyncMs) >= 4000) {
        last4gSyncMs = now;
        home.syncFromCloud4GState().catch(() => {});
      }
    }
  }, 1500);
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
  $('btn-volet-back')?.addEventListener('click', () => {
    vibrate(8);
    switchTab(state.previousTab && state.previousTab !== 'volet' ? state.previousTab : 'maison');
  });
  $('btn-open-pairing-from-settings')?.addEventListener('click', () => {
    vibrate(8);
    switchTab('appairage');
  });
  $('volets-filter-chips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-volets-filter]');
    if (!btn) return;
    vibrate(8);
    state.voletsFilter = btn.dataset.voletsFilter;
    renderVoletsTab();
  });

  // Theme toggles
  $('btn-theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'light' ? 'dark' : 'light');
  });
  $('btn-theme-dark').addEventListener('click', () => applyTheme('dark'));
  $('btn-theme-light').addEventListener('click', () => applyTheme('light'));

  // Mode simplifié Parents (#2) & Protection chaleur été (#8)
  $('toggle-parent-mode')?.addEventListener('change', (e) => {
    applyParentMode(e.target.checked);
  });
  $('btn-exit-parent-mode')?.addEventListener('click', () => {
    applyParentMode(false);
  });
  $('toggle-heat-protect')?.addEventListener('change', (e) => {
    state.heatProtectEnabled = Boolean(e.target.checked);
    try {
      localStorage.setItem(HEAT_PROTECT_KEY, state.heatProtectEnabled ? '1' : '0');
    } catch { /* ignore */ }
    showToast(
      state.heatProtectEnabled ? 'Protection chaleur été ≥ 29 °C activée' : 'Protection chaleur été désactivée',
      'info'
    );
  });

  // Scènes familiales en 1 clic (#1) + éditeur de modes
  renderScenesGrid();
  $('scenes-grid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-scene]');
    if (!btn) return;
    runScene(btn.dataset.scene);
  });
  $('btn-add-scene')?.addEventListener('click', () => openSceneModal(null));
  $('btn-toggle-edit-scenes')?.addEventListener('click', () => {
    editingScenesMode = !editingScenesMode;
    const btn = $('btn-toggle-edit-scenes');
    if (btn) btn.textContent = editingScenesMode ? '✓ Terminé' : '✎ Modifier';
    renderScenesGrid();
  });
  $('btn-close-scene-modal')?.addEventListener('click', closeSceneModal);
  $('btn-cancel-scene-modal')?.addEventListener('click', closeSceneModal);
  $('btn-delete-scene-modal')?.addEventListener('click', () => {
    const id = $('scene-id-input').value;
    const list = loadScenes().filter((x) => x.id !== id);
    if (list.length > 0) {
      saveScenes(list);
      renderScenesGrid();
      closeSceneModal();
      showToast('Mode supprimé', 'info', 2200);
    }
  });
  $('scene-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const list = loadScenes();
    const existingId = $('scene-id-input').value;
    const item = {
      id: existingId || `scene_${Date.now().toString(36)}`,
      emoji: ($('scene-emoji-input').value || '✨').trim(),
      name: ($('scene-name-input').value || 'Mode').trim(),
      sub: ($('scene-sub-input').value || '').trim(),
      shutters: $('scene-shutters-select').value,
      windows: $('scene-windows-select').value,
      heaters: $('scene-heaters-select').value,
      waterHeaters: $('scene-wh-select').value,
    };
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) list[idx] = item;
    else list.push(item);
    saveScenes(list);
    editingScenesMode = false;
    const editBtn = $('btn-toggle-edit-scenes');
    if (editBtn) editBtn.textContent = '✎ Modifier';
    renderScenesGrid();
    closeSceneModal();
    showToast(`Mode « ${item.name} » enregistré ✓`, 'success', 2400);
  });

  // Bouton 1 clic fermer les fenêtres sur le bandeau alerte (#10)
  $('btn-alert-close-windows')?.addEventListener('click', async () => {
    vibrate(16);
    clearAerationTimer();
    await home.controlGroup('velux_windows', 'close', 0, { channel: 'window' });
    showToast('Fenêtres de toit VELUX en cours de fermeture', 'success', 2800);
  });

  // Commandes globales Ma Maison
  document.querySelectorAll('#home-scope-chips [data-home-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.homeScope = btn.dataset.homeScope;
      renderMaisonTab();
    });
  });

  $('btn-home-open-all').addEventListener('click', async () => {
    const exec = async () => {
      vibrate(16);
      const n = await home.controlGroup(state.homeScope, 'open');
      showToast(`Ouverture lancée sur ${n} équipement(s)`, 'success', 2400);
    };
    if (state.homeScope === 'velux_windows') {
      confirmOpenRoofWindow('les 2 fenêtres de toit VELUX', exec);
    } else {
      exec();
    }
  });
  $('btn-home-half-all').addEventListener('click', async () => {
    const exec = async () => {
      vibrate(16);
      const n = await home.controlGroup(state.homeScope, 'position', 50);
      showToast(`Mi-hauteur 50% sur ${n} équipement(s)`, 'info', 2400);
    };
    if (state.homeScope === 'velux_windows') {
      confirmOpenRoofWindow('les 2 fenêtres de toit VELUX (50%)', exec);
    } else {
      exec();
    }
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
    if (sel?.hasWindow) {
      confirmOpenRoofWindow(`« ${sel.name} » (aération 25%)`, () => {
        home.controlDevice(sel.id, 'position', 25, { channel: 'window' });
      });
    }
  });
  $('btn-velux-win-open').addEventListener('click', () => {
    const sel = home.getSelectedDevice();
    if (sel?.hasWindow) {
      confirmOpenRoofWindow(`« ${sel.name} » (ouverture complète)`, () => {
        home.controlDevice(sel.id, 'open', 100, { channel: 'window' });
      });
    }
  });

  // Réglages Passerelle VELUX ACTIVE (HomeKit 8 chiffres)
  $('btn-velux-scan')?.addEventListener('click', () => {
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
      if (h) openClimateEditModal('heater', h);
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
    const hBoost = e.target.closest('[data-heater-boost]');
    if (hBoost) {
      vibrate(16);
      const res = await home.boostHeater(hBoost.dataset.heaterBoost, 30);
      renderClimateSection();
      if (res.ok) {
        showToast('🔥 Sèche-serviette lancé pour 30 min (arrêt auto)', 'success', 3200);
      } else {
        showToast(res.error || 'Erreur boost sèche-serviette', 'error', 3500);
      }
      return;
    }
    const whBoost = e.target.closest('[data-wh-boost]');
    if (whBoost) {
      vibrate(16);
      const res = await home.boostWaterHeater(whBoost.dataset.whBoost, 60);
      renderClimateSection();
      if (res.ok) {
        showToast('⏱ Boost chauffe-eau activé pour 1h (coupure auto)', 'success', 3200);
      } else {
        showToast(res.error || 'Chauffe-eau Shelly injoignable', 'error', 3500);
      }
      return;
    }
    const hsDel = e.target.closest('[data-hs-del]');
    if (hsDel) {
      const next = home.getHeaterSchedules().filter((x) => x.id !== hsDel.dataset.hsDel);
      await home.saveHeaterSchedules(next);
      renderHeaterSchedules();
      showToast('Créneau chauffage supprimé', 'info', 2200);
      return;
    }
    const editWh = e.target.closest('[data-edit-wh]');
    if (editWh) {
      const w = home.getClimateState().waterHeaters.find((x) => x.id === editWh.dataset.editWh);
      if (w) openClimateEditModal('waterHeater', w);
    }
  });

  // Toggle / Édition / Suppression créneau Planning Chauffage & Modal (onglet Horaires)
  $('btn-add-heater-schedule')?.addEventListener('click', () => openHeaterRuleModal(null));
  $('btn-close-hrule-modal')?.addEventListener('click', closeHeaterRuleModal);
  $('btn-cancel-hrule-modal')?.addEventListener('click', closeHeaterRuleModal);
  $('heater-rule-modal')?.addEventListener('click', (e) => {
    if (e.target === $('heater-rule-modal')) closeHeaterRuleModal();
  });

  $('hrule-days-selector')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hday]');
    if (!btn) return;
    const d = Number(btn.dataset.hday);
    if (hModalSelectedDays.has(d)) hModalSelectedDays.delete(d);
    else hModalSelectedDays.add(d);
    syncHeaterDaysButtons();
  });

  document.querySelectorAll('[data-hday-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.hdayPreset;
      if (p === 'weekdays') hModalSelectedDays = new Set([1, 2, 3, 4, 5]);
      else if (p === 'weekend') hModalSelectedDays = new Set([0, 6]);
      else hModalSelectedDays = new Set([0, 1, 2, 3, 4, 5, 6]);
      syncHeaterDaysButtons();
    });
  });

  $('btn-delete-hrule-modal')?.addEventListener('click', async () => {
    const id = $('hrule-id')?.value;
    if (!id) return;
    const next = home.getHeaterSchedules().filter((item) => item.id !== id);
    await home.saveHeaterSchedules(next);
    closeHeaterRuleModal();
    renderHeaterSchedules();
    showToast('Créneau chauffage supprimé', 'info', 2200);
  });

  $('heater-schedules-list')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-hs-edit]');
    if (editBtn) {
      const item = home.getHeaterSchedules().find((x) => x.id === editBtn.dataset.hsEdit);
      if (item) openHeaterRuleModal(item);
      return;
    }
    const delBtn = e.target.closest('[data-hs-del]');
    if (!delBtn) return;
    const id = delBtn.dataset.hsDel;
    const next = home.getHeaterSchedules().filter((item) => item.id !== id);
    await home.saveHeaterSchedules(next);
    renderHeaterSchedules();
    showToast('Créneau chauffage supprimé', 'info', 2200);
  });

  $('heater-schedules-list')?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('[data-hs-toggle]');
    if (!toggle) return;
    const id = toggle.dataset.hsToggle;
    const next = home.getHeaterSchedules().map((item) =>
      item.id === id ? { ...item, enabled: toggle.checked } : item
    );
    await home.saveHeaterSchedules(next);
    renderHeaterSchedules();
  });

  $('heater-rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (hModalSelectedTargets.size === 0) {
      showToast('Choisis au moins un radiateur ou le sèche-serviette', 'warn');
      return;
    }
    if (hModalSelectedDays.size === 0) {
      showToast('Choisis au moins un jour', 'warn');
      return;
    }
    const existingId = ($('hrule-id')?.value || '').trim();
    const name = ($('hrule-name')?.value || '').trim() || 'Créneau chauffage';
    const time = $('hrule-time')?.value || '07:00';
    const mode = $('hrule-mode')?.value || 'comfort';
    const targets = Array.from(hModalSelectedTargets);
    const heaters = home.getClimateState().heaters;
    const cleanItemModes = {};
    for (const tid of targets) {
      if (hModalItemModes[tid]) cleanItemModes[tid] = hModalItemModes[tid];
    }
    const days = Array.from(hModalSelectedDays).sort((a, b) => a - b);
    const heaterId = targets.length === heaters.length && Object.keys(cleanItemModes).length === 0
      ? 'all'
      : targets[0];

    const newItem = {
      id: existingId || `hs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name,
      days,
      time,
      heaterId,
      targets,
      mode,
      itemModes: cleanItemModes,
      enabled: true,
    };

    const current = home.getHeaterSchedules();
    const next = existingId
      ? current.map((x) => (x.id === existingId ? { ...newItem, enabled: x.enabled !== false } : x))
      : [...current, newItem];

    await home.saveHeaterSchedules(next);
    closeHeaterRuleModal();
    renderHeaterSchedules();
    showToast(existingId ? `Créneau « ${name} » mis à jour` : `Créneau « ${name} » ajouté (${time})`, 'success', 2400);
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

  // Réglages Profalux 868 MHz (CC1101 intégré sur ESP32-C6)
  $('btn-save-openprofalux')?.addEventListener('click', async () => {
    const host = $('input-openprofalux-host').value.trim() || 'http://192.168.1.50';
    home.saveOpenProfaluxConfig({ host, simulationMode: false });
    await home.syncToRemote({ triggerDownload: false });
    const test = await home.testOpenProfaluxConnection();
    if (test.ok) {
      showToast(`Boîtier CC1101 connecté sur ${host} !`, 'success');
    } else {
      showToast(test.error || 'Boîtier CC1101 injoignable', 'warn', 4200);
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
    renderShutterPosition(100 - Number(slider.value), { fromDrag: true });
  });
  slider.addEventListener('change', () => {
    state.isSliderDragging = false;
    const openPos = 100 - Number(slider.value);
    renderShutterPosition(openPos, { fromDrag: false });
    sendControl('position', openPos);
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
    const returnDate = $('input-vacation-return-date')?.value || '';
    await home.saveVacationConfig({ active: vac, returnDate });
    if (vac) {
      await home.setAllWaterHeatersState(false);
      renderClimateSection();
    }
    await persistSchedules(
      vac,
      state.schedules,
      vac
        ? 'Mode Vacances activé — programmations en pause & 2 chauffe-eau coupés'
        : 'Mode Vacances désactivé — horaires actifs'
    );
  });

  const saveVacDate = async () => {
    const returnDate = $('input-vacation-return-date')?.value || '';
    await home.saveVacationConfig({ active: state.vacationMode, returnDate });
    showToast(
      returnDate
        ? `Date de retour enregistrée (${returnDate} — rallumage chauffe-eau la veille à 20h)`
        : 'Date de retour effacée',
      'success',
      3600
    );
  };
  $('btn-save-vacation-date')?.addEventListener('click', saveVacDate);
  $('input-vacation-return-date')?.addEventListener('change', saveVacDate);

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

  // Onglet Réglages — Connexion (mode réel uniquement)
  document.querySelectorAll('[data-fill-host]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('input-host').value = btn.dataset.fillHost;
    });
  });

  $('btn-save-connection').addEventListener('click', async () => {
    const host = $('input-host').value.trim() || 'http://192.168.1.50';
    api.setConnection({ host, simulationMode: false });
    await loadAllData();
    if (state.online) {
      showToast(`Connecté à ${host}`, 'success');
    }
  });

  // Mise à jour OTA sans fil (#5)
  $('btn-ota-upload')?.addEventListener('click', async () => {
    const fileInput = $('input-ota-file');
    const statusEl = $('ota-status-text');
    const btn = $('btn-ota-upload');
    const file = fileInput?.files?.[0];
    if (!file) {
      showToast('Sélectionnez d’abord un fichier firmware (.bin)', 'warn');
      return;
    }
    btn.disabled = true;
    const origLabel = btn.textContent;
    btn.textContent = 'Envoi OTA…';
    if (statusEl) statusEl.textContent = `Transfert de ${file.name} (${Math.round(file.size / 1024)} Ko)…`;
    try {
      await home.uploadOtaFirmware(file);
      if (statusEl) statusEl.textContent = '✅ Firmware installé ! L’ESP32-C6 redémarre…';
      showToast('Mise à jour OTA réussie ! Redémarrage de l’ESP32-C6…', 'success', 5000);
      fileInput.value = '';
    } catch (err) {
      if (statusEl) statusEl.textContent = `❌ ${err?.message || 'Échec OTA'}`;
      showToast(err?.message || 'Échec de la mise à jour OTA', 'error', 5000);
    } finally {
      btn.disabled = false;
      btn.textContent = origLabel;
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

  // Association 1-clic des télécommandes murales physiques 868 MHz (écoute RX CC1101)
  const bindRxBtn = (btnId, shutterId, label) => {
    $(btnId)?.addEventListener('click', async () => {
      try {
        await home.bindPhysicalRemote(shutterId);
        showToast(`Télécommande murale associée à ${label} ✓`, 'success', 3000);
      } catch (err) {
        showToast(err?.message || "Appuie d'abord sur la télécommande murale", 'error', 4000);
      }
    });
  };
  bindRxBtn('btn-bind-rx-cuisine', 'Cuisine', 'Volet Cuisine');
  bindRxBtn('btn-bind-rx-bureau', 'AncienBureau', 'Ancien bureau');
  bindRxBtn('btn-bind-rx-fond', 'PieceDuFond', 'Pièce du fond');

  // Bouton mise à jour de l'appli Android en 1 clic par Wi-Fi
  window.__onApkUpdateError = (msg) => {
    showToast(`Mise à jour Wi-Fi impossible : ${msg}`, 'error', 5000);
  };
  $('btn-apk-wifi-update')?.addEventListener('click', triggerApkWifiUpdate);
  $('btn-banner-apk-update')?.addEventListener('click', triggerApkWifiUpdate);
  $('btn-banner-apk-dismiss')?.addEventListener('click', () => {
    const banner = $('apk-update-banner');
    if (banner) {
      dismissedApkVersion = Number(banner.dataset.version || 0);
      try { localStorage.setItem('volet_dismissed_apk_ver', String(dismissedApkVersion)); } catch {}
      banner.classList.add('hidden');
    }
  });

  $('btn-close-climate-modal')?.addEventListener('click', closeClimateEditModal);
  $('btn-cancel-climate-modal')?.addEventListener('click', closeClimateEditModal);
  $('climate-edit-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'climate-edit-modal') closeClimateEditModal();
  });
  $('btn-save-climate-modal')?.addEventListener('click', () => {
    const modal = $('climate-edit-modal');
    if (!modal) return;
    const kind = modal.dataset.kind;
    const id = modal.dataset.itemId;
    const name = ($('input-climate-name')?.value || '').trim();
    const room = ($('input-climate-room')?.value || '').trim();
    const addrOrHost = ($('input-climate-addr')?.value || '').trim();
    if (kind === 'heater') {
      home.updateHeaterConfig(id, { name, room, addr: addrOrHost });
    } else {
      const w = home.getClimateState().waterHeaters.find((x) => x.id === id);
      const isZigbee = w?.protocol === 'zigbee';
      home.updateWaterHeaterConfig(id, isZigbee ? { name, room, addr: addrOrHost } : { name, room, host: addrOrHost });
    }
    closeClimateEditModal();
    renderClimateSection();
    renderMaisonTab();
    home.syncToRemote({ triggerDownload: false }).catch(() => {});
    showToast(`${name || 'Équipement'} mis à jour et synchronisé !`, 'success', 2400);
  });

  // Écouteur temps réel du simulateur / API & Maison
  api.onStateChange((updatedStatus) => {
    handleStatusUpdate(updatedStatus);
  });
  home.onChange(() => {
    if (state.activeTab === 'maison') renderMaisonTab();
    if (state.activeTab === 'volets') renderVoletsTab();
    if (state.activeTab === 'chauffage') renderClimateSection();
    if (state.activeTab === 'volet') renderVoletTab();
  });
}

// ============================================================================
// Initialisation de l'application
// ============================================================================
const APP_BUILD_TS = 1798644200000;
let dismissedApkVersion = Number(localStorage.getItem('volet_dismissed_apk_ver') || 0);

function triggerApkWifiUpdate() {
  const pcBase = (home.getVeluxConfig()?.pcBridgeUrl || 'http://192.168.1.100:8765').replace(/\/+$/, '');
  const apkUrl = `${pcBase}/download/apk`;
  if (window.AndroidRelay && typeof window.AndroidRelay.installApkUpdate === 'function') {
    showToast('Téléchargement de la mise à jour en Wi-Fi…', 'info', 3000);
    window.AndroidRelay.installApkUpdate(apkUrl);
  } else {
    window.open(apkUrl, '_blank', 'noopener');
  }
}

async function checkAppUpdateAvailable() {
  if (!window.AndroidRelay || typeof window.AndroidRelay.installApkUpdate !== 'function') return;
  const banner = $('apk-update-banner');
  if (!banner) return;
  try {
    const pcBase = (home.getVeluxConfig()?.pcBridgeUrl || 'http://192.168.1.100:8765').replace(/\/+$/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`${pcBase}/download/version`, { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const data = await res.json();
    const srvVer = Number(data?.version || 0);
    if (data?.ok && srvVer > APP_BUILD_TS + 120000 && srvVer !== dismissedApkVersion) {
      banner.dataset.version = String(srvVer);
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  } catch {
    // Hors Wi-Fi maison
  }
}

async function bootstrap() {
  // Mode matériel réel actif en permanence (plus de mode Simulation)
  api.setConnection({ simulationMode: false });
  home.saveVeluxConfig({ simulationMode: false });
  home.saveOpenProfaluxConfig({ simulationMode: false });

  initTheme();
  initParentMode();
  initHeatProtectSetting();
  initShutterSlats();
  initDirectWindowDrag();
  populateCitySelect();
  syncVeluxForm();
  bindEvents();
  registerServiceWorker();

  const initialHash = window.location.hash.replace('#', '');
  if (!state.parentMode && PAGE_TITLES[initialHash]) {
    switchTab(initialHash);
  } else {
    renderMaisonTab();
  }

  setRangeFill($('position-slider'));
  await loadAllData({ silent: true });
  home.loadHeaterSchedulesFromRemote().catch(() => {});
  home.loadVacationConfigFromRemote().then(() => {
    if (state.activeTab === 'horaires') renderSchedulesTab();
  }).catch(() => {});
  if (!state.online) {
    await home.syncFromCloud4GState();
  } else {
    home.syncVeluxLivePositions().catch(() => {});
  }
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
  startWeatherLoop();
  checkAppUpdateAvailable();
  setInterval(checkAppUpdateAvailable, 15000);
  setInterval(() => {
    home.syncFromRemote().then((info) => {
      if (info?.imported) {
        renderMaisonTab();
        renderClimateSection();
        if (state.activeTab === 'volets') renderVoletsTab();
      }
    }).catch(() => {});
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkAppUpdateAvailable();
      home.syncFromRemote().then((info) => {
        if (info?.imported) {
          renderMaisonTab();
          renderClimateSection();
          if (state.activeTab === 'volets') renderVoletsTab();
        }
      }).catch(() => {});
    }
  });
  window.addEventListener('focus', () => checkAppUpdateAvailable());
}

bootstrap();
