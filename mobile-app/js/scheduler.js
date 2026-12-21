/**
 * Moteur de programmations horaires (fixes + lever/coucher du soleil avec bornes min/max)
 * Conforme au contrat partagé API_SPEC.md.
 */

import { computeSunTimes, formatMinutes } from './solar.js';

/**
 * Abréviations françaises des jours (indexées selon Date.getDay() : 0 = Dimanche .. 6 = Samedi).
 */
export const DAYS_FR = ['Di', 'Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'];

const FULL_DAYS_FR = [
  'Dimanche',
  'Lundi',
  'Mardi',
  'Mercredi',
  'Jeudi',
  'Vendredi',
  'Samedi',
];

/**
 * Raccourcis de sélection de jours de la semaine.
 */
export const PRESETS = {
  weekdays: [1, 2, 3, 4, 5],
  weekend: [6, 0],
  everyday: [0, 1, 2, 3, 4, 5, 6],
};

/**
 * Les 3 règles par défaut définies dans API_SPEC.md.
 */
export const DEFAULT_SCHEDULES = [
  {
    id: 'sch_1',
    name: 'Ouverture semaine',
    enabled: true,
    action: 'open',
    position: 100,
    trigger: 'fixed',
    hour: 7,
    minute: 30,
    offsetMin: 0,
    minTime: '06:30',
    maxTime: '09:30',
    days: [1, 2, 3, 4, 5],
  },
  {
    id: 'sch_2',
    name: 'Ouverture week-end',
    enabled: true,
    action: 'open',
    position: 100,
    trigger: 'sunrise',
    hour: 9,
    minute: 30,
    offsetMin: 30,
    minTime: '08:30',
    maxTime: '10:00',
    days: [6, 0],
  },
  {
    id: 'sch_3',
    name: 'Fermeture coucher du soleil',
    enabled: true,
    action: 'close',
    position: 0,
    trigger: 'sunset',
    hour: 19,
    minute: 0,
    offsetMin: 15,
    minTime: '17:00',
    maxTime: '22:00',
    days: [0, 1, 2, 3, 4, 5, 6],
  },
];

/**
 * Convertit une chaîne "HH:MM" en minutes depuis minuit [0..1439], ou null si vide/invalide.
 * @param {string|null|undefined} timeStr
 * @returns {number|null}
 */
export function parseTimeToMinutes(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  if (!trimmed) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Évalue l'heure exacte de déclenchement d'une règle pour un jour donné.
 * Prend en charge `fixed`, `sunrise + offsetMin`, `sunset + offsetMin` et les bornes `minTime` / `maxTime`.
 *
 * @param {object} rule Règle de programmation
 * @param {{ sunriseMin?: number, sunsetMin?: number, sunrise?: string, sunset?: string }} [sunTimes]
 * @returns {{ timeStr: string, minutes: number, clamped: boolean }}
 */
export function evaluateRuleTime(rule, sunTimes) {
  const trigger = rule?.trigger || 'fixed';
  let minutes = 0;
  let clamped = false;

  if (trigger === 'sunrise') {
    const baseMin = Number.isFinite(sunTimes?.sunriseMin)
      ? sunTimes.sunriseMin
      : (parseTimeToMinutes(sunTimes?.sunrise) ?? 7 * 60);
    const offset = Number.isFinite(Number(rule?.offsetMin)) ? Number(rule.offsetMin) : 0;
    minutes = baseMin + offset;
  } else if (trigger === 'sunset') {
    const baseMin = Number.isFinite(sunTimes?.sunsetMin)
      ? sunTimes.sunsetMin
      : (parseTimeToMinutes(sunTimes?.sunset) ?? 19 * 60);
    const offset = Number.isFinite(Number(rule?.offsetMin)) ? Number(rule.offsetMin) : 0;
    minutes = baseMin + offset;
  } else {
    const h = Number.isFinite(Number(rule?.hour)) ? Number(rule.hour) : 0;
    const m = Number.isFinite(Number(rule?.minute)) ? Number(rule.minute) : 0;
    minutes = h * 60 + m;
  }

  // Application des bornes minTime / maxTime si renseignées (principalement pour les règles solaires,
  // et respectées si explicitement définies sur une règle)
  if (trigger === 'sunrise' || trigger === 'sunset') {
    const minBound = parseTimeToMinutes(rule?.minTime);
    const maxBound = parseTimeToMinutes(rule?.maxTime);

    if (minBound !== null && minutes < minBound) {
      minutes = minBound;
      clamped = true;
    }
    if (maxBound !== null && minutes > maxBound) {
      minutes = maxBound;
      clamped = true;
    }
  }

  minutes = ((Math.round(minutes) % 1440) + 1440) % 1440;

  return {
    timeStr: formatMinutes(minutes),
    minutes,
    clamped,
  };
}

/**
 * Trouve le prochain événement programmé actif sur les 7 prochains jours.
 * Retourne `null` si le mode vacances est activé ou si aucune règle active ne correspond.
 *
 * @param {Array<object>} schedules
 * @param {boolean} vacationMode
 * @param {Date} [now=new Date()]
 * @param {number} [lat=46.5197]
 * @param {number} [lon=6.5660]
 * @returns {{ rule: object, timeStr: string, dayLabel: string, minutesUntil: number } | null}
 */
export function getNextScheduledEvent(
  schedules,
  vacationMode = false,
  now = new Date(),
  lat = 46.5197,
  lon = 6.5660
) {
  if (vacationMode || !Array.isArray(schedules) || schedules.length === 0) {
    return null;
  }

  const activeRules = schedules.filter(
    (r) => r && r.enabled && Array.isArray(r.days) && r.days.length > 0
  );
  if (activeRules.length === 0) {
    return null;
  }

  const refDate = now instanceof Date ? now : new Date(now);
  const nowMinutes = refDate.getHours() * 60 + refDate.getMinutes();

  let best = null;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const targetDate = new Date(
      refDate.getFullYear(),
      refDate.getMonth(),
      refDate.getDate() + dayOffset,
      12,
      0,
      0
    );
    const dow = targetDate.getDay();
    const sunTimes = computeSunTimes(targetDate, lat, lon);

    for (const rule of activeRules) {
      if (!rule.days.includes(dow)) continue;

      const evaluated = evaluateRuleTime(rule, sunTimes);
      const minutesUntil = dayOffset * 1440 + (evaluated.minutes - nowMinutes);

      if (minutesUntil <= 0) continue;

      if (!best || minutesUntil < best.minutesUntil) {
        let dayLabel;
        if (dayOffset === 0) {
          dayLabel = "Aujourd'hui";
        } else if (dayOffset === 1) {
          dayLabel = 'Demain';
        } else {
          dayLabel = FULL_DAYS_FR[dow];
        }

        best = {
          rule,
          timeStr: evaluated.timeStr,
          dayLabel,
          minutesUntil,
        };
      }
    }

    // Dès qu'un événement est trouvé sur un jour donné, aucun jour ultérieur ne peut être plus proche
    if (best) {
      break;
    }
  }

  return best;
}

/**
 * Génère une nouvelle règle de programmation vierge avec identifiant unique.
 * @returns {object}
 */
export function createEmptyRule() {
  const rand = Math.random().toString(36).slice(2, 6);
  const id = `sch_${Date.now().toString(36)}_${rand}`;
  return {
    id,
    name: 'Nouvelle programmation',
    enabled: true,
    action: 'open',
    position: 100,
    trigger: 'fixed',
    hour: 8,
    minute: 0,
    offsetMin: 0,
    minTime: '',
    maxTime: '',
    days: [...PRESETS.weekdays],
  };
}
