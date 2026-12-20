// Mapy.com place search and reverse geocoding.
import { settings } from './settings.js';
import { getLang } from './i18n.js';

const API = 'https://api.mapy.com/v1';

function regional(item) {
  const out = {};
  for (const r of item.regionalStructure || []) {
    if (r.type === 'regional.municipality' && !out.municipality) out.municipality = r.name;
    if (r.type === 'regional.region' && !out.region) out.region = r.name;
    if (r.type === 'regional.country') { out.country = r.name; out.countryCode = r.isoCode || null; }
  }
  return out;
}

function pos(item) {
  const p = item.position || {};
  return { lat: p.lat ?? p.latitude, lon: p.lon ?? p.lng ?? p.longitude };
}

export async function searchPlaces(query) {
  const key = settings.mapyKey;
  if (!key) throw new Error('no-key');
  const url = `${API}/geocode?query=${encodeURIComponent(query)}&lang=${getLang()}&limit=8`
    + `&apikey=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (data.items || []).map((it) => ({
    name: it.name || it.label || '?',
    sub: it.location || '',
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
