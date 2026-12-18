// Shared code for Charlotte's weather wardrobe: encryption, weather lookups and matching.
// Everything runs in the browser. Weather comes from Open-Meteo (free, no key).

const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = {
  from(buf) {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  },
  to(str) {
    const bin = atob(String(str).replace(/\s/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  },
};

// ---------- Encryption (AES-GCM, key from passcode via PBKDF2) ----------

export async function deriveKey(passcode, saltB64) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passcode.trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64.to(saltB64), iterations: 250000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportKey(key) {
  return b64.from(await crypto.subtle.exportKey('raw', key));
}

export async function importKey(rawB64) {
  return crypto.subtle.importKey('raw', b64.to(rawB64), 'AES-GCM', true, ['encrypt', 'decrypt']);
}

// Output layout: 12-byte IV followed by the ciphertext.
export async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}

export async function decryptBytes(key, buf) {
  const bytes = new Uint8Array(buf);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}

export const encryptJSON = (key, obj) => encryptBytes(key, enc.encode(JSON.stringify(obj)));
export const decryptJSON = async (key, buf) => JSON.parse(dec.decode(await decryptBytes(key, buf)));

// ---------- Weather ----------

const DAILY = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min',
  'apparent_temperature_max', 'apparent_temperature_min',
  'precipitation_sum', 'snowfall_sum', 'wind_speed_10m_max', 'sunshine_duration',
];

// Average humidity from 8am to 8pm on day n of an hourly series that starts at midnight.
function daytimeHumidity(series, n) {
  const v = (series || []).slice(n * 24 + 8, n * 24 + 21).filter(x => x != null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Weather service said ${r.status}`);
  return r.json();
}

function dayFrom(d, i) {
  return {
    code: d.weather_code[i],
    tMax: d.temperature_2m_max[i], tMin: d.temperature_2m_min[i],
    fMax: d.apparent_temperature_max[i], fMin: d.apparent_temperature_min[i],
    rain: d.precipitation_sum[i] ?? 0, snow: d.snowfall_sum[i] ?? 0,
    wind: d.wind_speed_10m_max[i], sun: Math.round((d.sunshine_duration?.[i] ?? 0) / 360) / 10,
  };
}

// Weather on a past day at a place. dateStr is YYYY-MM-DD local to that place.
// hour (0-23) is optional: when known we also keep the temperature at that hour.
export async function weatherOn(lat, lon, dateStr, hour) {
  const ageDays = (Date.now() - new Date(dateStr + 'T12:00:00').getTime()) / 864e5;
  // The archive lags by about 5 days, so recent days come from the forecast service's past data.
  const host = ageDays > 7 ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const q = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), start_date: dateStr, end_date: dateStr,
    daily: DAILY.join(','), hourly: 'temperature_2m,apparent_temperature,relative_humidity_2m', timezone: 'auto',
  });
  const j = await getJSON(`${host}?${q}`);
  const day = dayFrom(j.daily, 0);
  if (day.tMax == null) throw new Error('No weather recorded for that day yet');
  day.hum = daytimeHumidity(j.hourly.relative_humidity_2m, 0);
  if (hour != null && j.hourly?.temperature_2m?.[hour] != null) {
    day.tAt = j.hourly.temperature_2m[hour];
    day.fAt = j.hourly.apparent_temperature[hour];
    day.hour = hour;
  }
  return day;
}

// Today and tomorrow plus the current conditions and the next hours.
export async function forecast(lat, lon) {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'auto', forecast_days: '2',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation,is_day',
    daily: DAILY.concat(['precipitation_probability_max', 'sunrise', 'sunset']).join(','),
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code,is_day,relative_humidity_2m,wind_speed_10m',
  });
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
  const days = [0, 1].map(i => ({ ...dayFrom(j.daily, i), hum: daytimeHumidity(j.hourly.relative_humidity_2m, i), chance: j.daily.precipitation_probability_max[i], date: j.daily.time[i] }));
  const h = j.hourly;
  // Every hour of both days, so the app can show a full day at a glance.
  const hourly = h.time.map((t, k) => ({
    t, temp: h.temperature_2m[k], feels: h.apparent_temperature[k], chance: h.precipitation_probability[k],
    code: h.weather_code[k], day: h.is_day[k], wind: h.wind_speed_10m[k],
  }));
  return { current: j.current, days, hourly, tz: j.timezone };
}

export async function searchPlace(name) {
  const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(name)}`);
  return (j.results || []).map(r => ({ name: r.name, area: [r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude }));
}

// Free reverse geocoder that works from a browser without a key.
export async function placeName(lat, lon) {
  try {
    const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
    return j.city || j.locality || j.principalSubdivision || '';
  } catch { return ''; }
}

// ---------- Describing weather ----------

export function describe(code) {
  if (code === 0) return 'Clear';
  if (code <= 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code <= 48) return 'Foggy';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code <= 86) return 'Snow showers';
  return 'Thunderstorms';
}

export function kind(code) {
  if (code <= 1) return 'sun';
  if (code <= 3) return 'cloud';
  if (code <= 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'rain';
}

export const isWet = d => d.rain >= 1 || d.snow > 0 || (d.chance ?? 0) >= 60;

// ---------- Matching ----------
// Lower score means a closer match. Feels-like temperature counts most,
// then whether it was wet, then wind and humidity. Charlotte's verdict on an outfit shifts it:
// "too cold" means it suits warmer days, "too warm" means it suits colder days.

const SHIFT = { cold: 3, warm: -3 };

export function score(today, entry) {
  const w = entry.weather;
  const s = SHIFT[entry.verdict] || 0;
  let d = Math.abs(today.fMax - (w.fMax + s)) + 0.6 * Math.abs(today.fMin - (w.fMin + s));
  if (isWet(today) !== isWet(w)) d += 3;
  if ((today.snow > 0) !== (w.snow > 0)) d += 3;
  d += Math.abs(today.wind - w.wind) / 12;
  if (today.hum != null && w.hum != null) d += Math.abs(today.hum - w.hum) / 15;
  return d;
}

export function rank(today, entries, n = 8) {
  return entries.map(e => ({ e, s: score(today, e) })).sort((a, b) => a.s - b.s).slice(0, n);
}

// ---------- Units ----------

export function units() {
  try { return localStorage.getItem('units') || 'C'; } catch { return 'C'; }
}
export const temp = (c, u = units()) => c == null ? '–' : Math.round(u === 'F' ? c * 9 / 5 + 32 : c) + '°';
export const tempDiff = (dc, u = units()) => Math.round(u === 'F' ? dc * 9 / 5 : dc);

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function prettyDate(dateStr, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString(undefined, opts);
}
