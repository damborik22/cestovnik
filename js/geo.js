// Place search (Mapy.com, and OpenStreetMap for what it doesn't know) and
// reverse geocoding (Mapy.com).
import { settings } from './settings.js';
import { t, getLang } from './i18n.js';

const API = 'https://api.mapy.com/v1';

// Mapy.com lists several regional.region levels (okres, kraj, ...): keep
// them all, and use the kraj as "region" when there is one.
function regional(item) {
  const out = { regions: [] };
  for (const r of item.regionalStructure || []) {
    if (r.type === 'regional.municipality' && !out.municipality) out.municipality = r.name;
    if (r.type === 'regional.region') out.regions.push(r.name);
    if (r.type === 'regional.country') { out.country = r.name; out.countryCode = r.isoCode || null; }
  }
  const kraj = out.regions.find((n) => /kraj|praha|vysočina|region$/i.test(n) && !/^okres/i.test(n));
  out.district = out.regions.find((n) => /^okres|district$/i.test(n)) || null;
  out.region = kraj || out.regions[out.regions.length - 1] || null;
  return out;
}

function pos(item) {
  const p = item.position || {};
  return { lat: p.lat ?? p.latitude, lon: p.lon ?? p.lng ?? p.longitude };
}

// "suggest" is Mapy.com's search for text still being typed: it forgives typos
// and missing accents. near ({ lat, lng }) puts closer results first.
export async function searchPlaces(query, near = null) {
  const key = settings.mapyKey;
  if (!key) throw new Error('no-key');
  const url = `${API}/suggest?query=${encodeURIComponent(query.slice(0, 150))}&lang=${getLang()}&limit=12`
    + (near ? `&preferNear=${near.lng.toFixed(3)},${near.lat.toFixed(3)}` : '')
    + `&apikey=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (data.items || []).map((it) => ({
    name: it.name || it.label || '?',
    sub: [it.name && it.label, it.location].filter(Boolean).join(' · '),
    ...pos(it),
    ...regional(it),
  })).filter((i) => i.lat != null && i.lon != null);
}

/* ---------------- OpenStreetMap ---------------- */

// Photon, a free search over OpenStreetMap data run by komoot. It knows rocks,
// springs and viewpoints that Mapy.com's search doesn't, and needs no key. It is
// offered for reasonable use only and drops clients that ask too often, so ask
// it once the typing has stopped, never for every letter.
const PHOTON = 'https://photon.komoot.io/api/';
const KINDS = ['viewpoint', 'rock', 'stone', 'peak', 'cliff', 'cave_entrance', 'spring', 'waterfall', 'castle', 'ruins', 'museum', 'attraction', 'memorial'];

let osmStop = null;

export async function searchOsm(query, near = null) {
  const url = `${PHOTON}?q=${encodeURIComponent(query.slice(0, 150))}&limit=8`
    + (getLang() === 'en' ? '&lang=en' : '') // Czech isn't offered: local names come back
    + (near ? `&lat=${near.lat.toFixed(1)}&lon=${near.lng.toFixed(1)}&zoom=8` : '');
  osmStop?.abort(); // only the newest search matters
  const stop = osmStop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  let data;
  try {
    const res = await fetch(url, { signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } finally {
    clearTimeout(timer);
  }
  const text = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const out = [];
  for (const f of Array.isArray(data?.features) ? data.features : []) {
    const p = f?.properties || {};
    const at = f?.geometry?.coordinates;
    const [lon, lat] = Array.isArray(at) ? at : [];
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    const street = [text(p.street), text(p.housenumber)].filter(Boolean).join(' ');
    const name = text(p.name) || street;
    if (!name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) continue;
    // the same thing is often on the map twice, as a point and as an outline
    if (out.some((o) => sameSpot(o, { name, lat, lon }))) continue;
    const code = /^[a-z]{2}$/i.test(text(p.countrycode)) ? p.countrycode.toUpperCase() : null;
    const country = (code && countryName(code)) || text(p.country) || null;
    const town = text(p.city) || (['city', 'town', 'village'].includes(p.osm_value) ? name : '');
    out.push({
      name,
      lat,
      lon,
      sub: [KINDS.includes(p.osm_value) ? t(`osm_${p.osm_value}`) : '', town === name ? '' : town, text(p.state) || text(p.county), code === 'CZ' ? '' : country]
        .filter(Boolean).join(' · '),
      municipality: town || null,
      district: text(p.county) || null,
      region: text(p.state) || null,
      country,
      countryCode: code,
    });
  }
  return out;
}

function countryName(code) {
  try { return new Intl.DisplayNames([getLang()], { type: 'region' }).of(code); } catch { return null; }
}

export const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const sameSpot = (a, b) => plain(a.name) === plain(b.name) && metres(a, b) < 200;

// Best effort: name and region for a point. Returns {} when offline or without a key.
export async function reverseGeocode(lat, lon) {
  const key = settings.mapyKey;
  if (!key) return {};
  try {
    const url = `${API}/rgeocode?lat=${lat}&lon=${lon}&lang=${getLang()}`
      + `&apikey=${encodeURIComponent(key)}`;
    const res = await fetch(url);
    if (!res.ok) return {};
    const data = await res.json();
    const it = (data.items || [])[0];
    if (!it) return {};
    const reg = regional(it);
    // a street address is a poor default name: prefer the town
    const name = it.type === 'regional.address' || it.type === 'regional.street'
      ? (reg.municipality || it.name) : it.name;
    return { name, ...reg };
  } catch {
    return {};
  }
}

// Reads coordinates as Mapy.com, Google Maps and geocaching write them:
// "49.5628N, 15.9392E", "49.5628, 15.9392", "N 49° 33.768 E 015° 56.352",
// 49°33'46"N 15°56'21"E, or Czech "49,5628 15,9392". Returns null for other text.
export function parseCoords(text) {
  const s = String(text).trim().toUpperCase().replace(/[−–]/g, '-');
  if (!/^[\d\s.,;°º˚'′’"″”NSEWJVZ+-]+$/.test(s)) return null;
  const num = String.raw`[+-]?\d+(?:[.,]\d+)?`;
  let a;
  let b;
  let axisA = 'lat';
  let m = s.match(/^([NSEWJVZ])([^A-Z]+)([NSEWJVZ])([^A-Z]+)$/);
  if (m) m = [m[0], m[2], m[1], m[4], m[3]]; // letters in front
  else m = s.match(/^([^A-Z]+)([NSEWJVZ])([^A-Z]+)([NSEWJVZ])[\s.,;]*$/);
  if (m) {
    const czech = /[JVZ]/.test(m[2] + m[4]); // S is "sever" (north) next to V, Z or J
    const axis = (c) => ('EWVZ'.includes(c) ? 'lon' : 'lat');
    const south = (c) => (czech ? 'JZ' : 'SW').includes(c);
    if (axis(m[2]) === axis(m[4])) return null;
    axisA = axis(m[2]);
    [a, b] = [angle(m[1]), angle(m[3])];
    if (a != null && south(m[2])) a = -Math.abs(a);
    if (b != null && south(m[4])) b = -Math.abs(b);
  } else if (/[A-Z]/.test(s)) {
    return null;
  } else if (/[°º˚]/.test(s)) {
    // a comma right between two digits is a decimal comma, not the separator
    m = s.replace(/([^\d\s]),/g, '$1 ').match(/^(.+?)(?:\s*;\s*|,\s+|\s+)([+-]?\d+(?:[.,]\d+)?\s*[°º˚].*)$/);
    if (!m) return null;
    [a, b] = [angle(m[1]), angle(m[2])];
  } else {
    m = s.match(new RegExp(`^(${num})(?:\\s*[,;]\\s*|\\s+)(${num})$`));
    // whole numbers are more likely a house number or a year
    if (!m || !/\d[.,]\d/.test(m[1]) || !/\d[.,]\d/.test(m[2])) return null;
    [a, b] = [angle(m[1]), angle(m[2])];
  }
  if (a == null || b == null) return null;
  const [lat, lon] = axisA === 'lat' ? [a, b] : [b, a];
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

// Degrees, minutes and seconds ("49° 33' 46.2") as a decimal number.
function angle(part) {
  const n = (part.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.')));
  if (!n.length || n.length > 3 || n.slice(1).some((x) => x >= 60)) return null;
  const v = n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
  return /^\s*-/.test(part) ? -v : v;
}

export const NEAR_M = 300; // places this close may well be one and the same

// Distance between two points { lat, lon }.
export function metres(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
