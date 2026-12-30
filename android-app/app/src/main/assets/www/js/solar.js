/**
 * Moteur astronomique solaire — Algorithme NOAA exact
 * Calcule les heures de lever et de coucher du soleil pour n'importe quelle date et position GPS.
 * Zénith officiel civil/solaire : 90.833° (inclut la réfraction atmosphérique et le rayon solaire).
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const SOLAR_ZENITH = 90.833;

/**
 * Villes prédéfinies (Suisse romande & France) avec coordonnées GPS et fuseau POSIX ESP32.
 */
export const CITIES = [
  {
    name: 'Cruseilles (Haute-Savoie)',
    city: 'Cruseilles',
    lat: 46.0342,
    lon: 6.1072,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Lausanne / EPFL',
    city: 'Lausanne',
    lat: 46.5197,
    lon: 6.5660,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Genève',
    city: 'Genève',
    lat: 46.2044,
    lon: 6.1432,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Fribourg',
    city: 'Fribourg',
    lat: 46.8065,
    lon: 7.1620,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Neuchâtel',
    city: 'Neuchâtel',
    lat: 46.9900,
    lon: 6.9293,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Sion',
    city: 'Sion',
    lat: 46.2331,
    lon: 7.3606,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Paris',
    city: 'Paris',
    lat: 48.8566,
    lon: 2.3522,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Lyon',
    city: 'Lyon',
    lat: 45.7640,
    lon: 4.8357,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
  {
    name: 'Annecy',
    city: 'Annecy',
    lat: 45.8992,
    lon: 6.1294,
    timezone: 'CET-1CEST,M3.5.0,M10.5.0/3',
  },
];

const SHORT_DAYS_FR = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'];
const SHORT_MONTHS_FR = [
  'janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin',
  'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.',
];

/**
 * Normalise un nombre de minutes dans [0..1439] et le formate en "HH:MM".
 * @param {number} min
 * @returns {string}
 */
export function formatMinutes(min) {
  if (!Number.isFinite(min)) return '--:--';
  const normalized = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Calcule le jour julien à 00:00 UTC pour une date calendaire (année, mois 1..12, jour 1..31).
 */
function toJulianDayUTC0(year, month, day) {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + B - 1524.5;
}

/**
 * Calcule l'équation du temps (minutes) et la déclinaison solaire (radians) pour un jour julien donné.
 * Équations NOAA / Jean Meeus (Astronomical Algorithms).
 */
function computeSolarEphemeris(jd) {
  const T = (jd - 2451545.0) / 36525.0;

  // Longitude moyenne géométrique du Soleil (degrés)
  const L0 = (((280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360) + 360) % 360;
  // Anomalie moyenne géométrique du Soleil (degrés)
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;
  // Excentricité de l'orbite terrestre
  const ecc = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // Équation du centre du Soleil (degrés)
  const sunEqCenter =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  // Longitude vraie et apparente du Soleil (degrés)
  const sunTrueLong = L0 + sunEqCenter;
  const omega = 125.04 - 1934.136 * T;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);

  // Obliquité moyenne et corrigée de l'écliptique (degrés)
  const meanObliq =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * DEG2RAD);

  // Déclinaison solaire (radians)
  const declRad = Math.asin(Math.sin(obliqCorr * DEG2RAD) * Math.sin(sunAppLong * DEG2RAD));

  // Équation du temps (minutes)
  const y = Math.tan((obliqCorr / 2) * DEG2RAD);
  const y2 = y * y;
  const L0rad = L0 * DEG2RAD;
  const eqTimeMin =
    4 *
    RAD2DEG *
    (y2 * Math.sin(2 * L0rad) -
      2 * ecc * Math.sin(Mrad) +
      4 * ecc * y2 * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y2 * y2 * Math.sin(4 * L0rad) -
      1.25 * ecc * ecc * Math.sin(2 * Mrad));

  return { eqTimeMin, declRad };
}

/**
 * Calcule l'angle horaire du lever/coucher (en degrés) pour une latitude et une déclinaison données.
 */
function computeHourAngleDeg(latDeg, declRad) {
  const latRad = latDeg * DEG2RAD;
  const cosHA =
    Math.cos(SOLAR_ZENITH * DEG2RAD) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);
  const clamped = Math.max(-1, Math.min(1, cosHA));
  return Math.acos(clamped) * RAD2DEG;
}

/**
 * Calcule les horaires de lever et coucher du soleil selon l'algorithme NOAA exact.
 * Utilise le fuseau horaire local de `date.getTimezoneOffset()`.
 *
 * @param {Date|string|number} [date=new Date()] Date locale souhaitée
 * @param {number} [lat=46.5197] Latitude en degrés (+ Nord)
 * @param {number} [lon=6.5660] Longitude en degrés (+ Est)
 * @returns {{ sunriseMin: number, sunsetMin: number, sunrise: string, sunset: string, dayLengthMin: number }}
 */
export function computeSunTimes(date = new Date(), lat = 46.5197, lon = 6.5660) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();

  // Décalage horaire local en minutes par rapport à UTC (+60 en CET, +120 en CEST)
  const tzOffsetMin = -d.getTimezoneOffset();

  const jd0 = toJulianDayUTC0(year, month, day);
  // Première estimation à midi solaire UTC
  const ephNoon = computeSolarEphemeris(jd0 + 0.5 - lon / 360);
  const haNoon = computeHourAngleDeg(lat, ephNoon.declRad);

  const sunriseUtcEst = 720 - 4 * (lon + haNoon) - ephNoon.eqTimeMin;
  const sunsetUtcEst = 720 - 4 * (lon - haNoon) - ephNoon.eqTimeMin;

  // Raffinement itératif exact à l'instant estimé du lever et du coucher
  const ephRise = computeSolarEphemeris(jd0 + sunriseUtcEst / 1440);
  const haRise = computeHourAngleDeg(lat, ephRise.declRad);
  const sunriseUtc = 720 - 4 * (lon + haRise) - ephRise.eqTimeMin;

  const ephSet = computeSolarEphemeris(jd0 + sunsetUtcEst / 1440);
  const haSet = computeHourAngleDeg(lat, ephSet.declRad);
  const sunsetUtc = 720 - 4 * (lon - haSet) - ephSet.eqTimeMin;

  const sunriseLocal = sunriseUtc + tzOffsetMin;
  const sunsetLocal = sunsetUtc + tzOffsetMin;

  const sunriseMin = ((Math.round(sunriseLocal) % 1440) + 1440) % 1440;
  const sunsetMin = ((Math.round(sunsetLocal) % 1440) + 1440) % 1440;
  const dayLengthMin = Math.max(0, Math.round(sunsetLocal - sunriseLocal));

  return {
    sunriseMin,
    sunsetMin,
    sunrise: formatMinutes(sunriseMin),
    sunset: formatMinutes(sunsetMin),
    dayLengthMin,
  };
}

/**
 * Retourne les prévisions solaires sur les 7 prochains jours (aujourd'hui inclus).
 *
 * @param {number} [lat=46.5197]
 * @param {number} [lon=6.5660]
 * @param {Date} [startDate=new Date()]
 * @returns {Array<{ date: string, dayLabel: string, dateLabel: string, sunrise: string, sunset: string, sunriseMin: number, sunsetMin: number, dayLengthMin: number }>}
 */
export function getSevenDayForecast(lat = 46.5197, lon = 6.5660, startDate = new Date()) {
  const base = startDate instanceof Date ? startDate : new Date(startDate);
  const results = [];

  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, 12, 0, 0);
    const sun = computeSunTimes(d, lat, lon);

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');

    let dayLabel;
    if (i === 0) {
      dayLabel = "Aujourd'hui";
    } else if (i === 1) {
      dayLabel = 'Demain';
    } else {
      dayLabel = SHORT_DAYS_FR[d.getDay()];
    }

    const dateLabel = `${d.getDate()} ${SHORT_MONTHS_FR[d.getMonth()]}`;

    results.push({
      date: `${yyyy}-${mm}-${dd}`,
      dayLabel,
      dateLabel,
      sunrise: sun.sunrise,
      sunset: sun.sunset,
      sunriseMin: sun.sunriseMin,
      sunsetMin: sun.sunsetMin,
      dayLengthMin: sun.dayLengthMin,
    });
  }

  return results;
}
