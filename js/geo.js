// Mapy.com place search and reverse geocoding.
import { settings } from './settings.js';
import { getLang } from './i18n.js';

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
