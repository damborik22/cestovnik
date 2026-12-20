// "Trip ideas" layer: clickable castles, ruins, viewpoints, museums and peaks
// from OpenStreetMap (Overpass API), for the area in view.
import { t } from './i18n.js';
import { settings, saveSettings } from './settings.js';

/* global L */

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const MIN_ZOOM = 11;
const LIMIT = 400;

export const CATEGORIES = [
  {
    key: 'castle', icon: '🏰',
    q: ['nwr["historic"="castle"]["name"]["ruins"!="yes"]', 'nwr["historic"="manor"]["name"]'],
  },
  {
    key: 'ruins', icon: '🧱',
    q: ['nwr["historic"="castle"]["name"]["ruins"="yes"]', 'nwr["historic"="ruins"]["name"]'],
  },
  {
    key: 'view', icon: '🔭',
    q: ['nwr["man_made"="tower"]["tower:type"="observation"]', 'nwr["tourism"="viewpoint"]["name"]'],
  },
  { key: 'museum', icon: '🏛️', q: ['nwr["tourism"="museum"]["name"]'] },
  { key: 'peak', icon: '⛰️', q: ['node["natural"="peak"]["name"]'] },
];

function categoryOf(tags) {
  if (tags.historic === 'castle' && tags.ruins !== 'yes') return 'castle';
  if (tags.historic === 'manor') return 'castle';
  if (tags.historic === 'ruins' || (tags.historic === 'castle' && tags.ruins === 'yes')) return 'ruins';
  if (tags.man_made === 'tower' || tags.tourism === 'viewpoint') return 'view';
  if (tags.tourism === 'museum') return 'museum';
  if (tags.natural === 'peak') return 'peak';
  return null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let map;
let layer;
let onAdd;          // (item, status) => void, provided by the diary
let banner;
let timer = null;
let seq = 0;
let controller = null;
const cache = new Map(); // query key -> elements (this session only)
let attributed = false;

export function enabledCategories() {
  return settings.poi || [];
}

export function setCategories(keys) {
  saveSettings({ poi: keys });
  refreshSoon(0);
}

function pinFor(item) {
  const cat = CATEGORIES.find((c) => c.key === item.cat);
  return L.marker([item.lat, item.lon], {
    icon: L.divIcon({
      className: 'poi',
      html: `<span>${cat.icon}</span>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    }),
    title: item.name,
  }).bindPopup(() => popupFor(item), { closeButton: false, offset: [0, -8] });
}

function popupFor(item) {
  const div = document.createElement('div');
  div.className = 'popup';
  const extra = [t(`poi_${item.cat}`), item.ele ? `${Math.round(item.ele)} m` : ''].filter(Boolean).join(' · ');
  const wiki = item.wikipedia ? item.wikipedia.split(':') : null;
  div.innerHTML = `<b>${esc(item.name)}</b><small>${esc(extra)}</small>
    ${wiki && wiki.length === 2 ? `<a class="wiki" href="https://${esc(wiki[0])}.wikipedia.org/wiki/${encodeURIComponent(wiki[1])}" target="_blank" rel="noopener">Wikipedie</a>` : ''}
    <div class="popup-actions">
      <button data-status="visited">${t('add_visited')}</button>
      <button data-status="wish">${t('add_wish')}</button>
    </div>`;
  div.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    map.closePopup();
    onAdd(item, b.dataset.status);
  }));
  return div;
}

function buildQuery(cats, b) {
  const bbox = `${b.getSouth().toFixed(4)},${b.getWest().toFixed(4)},${b.getNorth().toFixed(4)},${b.getEast().toFixed(4)}`;
  const parts = CATEGORIES.filter((c) => cats.includes(c.key)).flatMap((c) => c.q.map((q) => `${q}(${bbox});`));
  return `[out:json][timeout:20];(${parts.join('')});out center tags ${LIMIT};`;
}

async function load() {
  const cats = enabledCategories();
  layer.clearLayers();
  if (!cats.length) return;
  if (map.getZoom() < MIN_ZOOM) {
    banner(t('poi_zoom_in'), 2500);
    return;
  }
  if (!attributed) {
    map.attributionControl.addAttribution('Tipy: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>');
    attributed = true;
  }
  // round the area a little so small pans reuse the same answer
  const b = map.getBounds().pad(0.15);
  const r = (x) => Math.round(x * 50) / 50;
  const rounded = L.latLngBounds([r(b.getSouth()) - 0.02, r(b.getWest()) - 0.02], [r(b.getNorth()) + 0.02, r(b.getEast()) + 0.02]);
  const query = buildQuery(cats, rounded);
  const mySeq = ++seq;
  let elements = cache.get(query);
  if (!elements) {
    controller?.abort();
    controller = new AbortController();
    try {
      const res = await fetch(OVERPASS, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      elements = (await res.json()).elements || [];
      cache.set(query, elements);
    } catch (e) {
      if (e.name !== 'AbortError') banner(t('poi_failed'), 3000);
      return;
    }
  }
  if (mySeq !== seq) return;
  layer.clearLayers();
  const seen = new Set();
  for (const el of elements) {
    const tags = el.tags || {};
    const cat = categoryOf(tags);
    if (!cat || !cats.includes(cat)) continue;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    const name = tags[`name:${document.documentElement.lang}`] || tags.name || t(`poi_${cat}`);
    if (lat == null || lon == null) continue;
    const dedupe = `${name}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    layer.addLayer(pinFor({ cat, name, lat, lon, ele: parseFloat(tags.ele) || null, wikipedia: tags.wikipedia }));
  }
}

function refreshSoon(ms = 500) {
  clearTimeout(timer);
  timer = setTimeout(load, ms);
}

export function initPoi(theMap, addCallback, theBanner) {
  map = theMap;
  onAdd = addCallback;
  banner = theBanner;
  layer = L.layerGroup().addTo(map);
  map.on('moveend', () => { if (enabledCategories().length) refreshSoon(); });
  if (enabledCategories().length) refreshSoon(0);
}
