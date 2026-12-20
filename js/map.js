// Leaflet map with Mapy.com raster tiles (OpenStreetMap fallback without a key).
import { t } from './i18n.js';
import { settings } from './settings.js';

/* global L */

export const MAPSETS = ['outdoor', 'basic', 'aerial', 'winter'];
const CZ_CENTER = [49.8, 15.5];
const CZ_ZOOM = 7;

let map;
let tileLayer = null;
let logoControl = null;

function mapyLayer(mapset, key) {
  return L.tileLayer(
    `https://api.mapy.com/v1/maptiles/${mapset}/256/{z}/{x}/{y}?apikey=${encodeURIComponent(key)}`,
    {
      minZoom: 0,
      maxZoom: 19,
      // keep more already-loaded tiles around the view, so panning back
      // doesn't request them again
      keepBuffer: 6,
      attribution: '<a href="https://api.mapy.com/copyright" target="_blank" rel="noopener">&copy; Seznam.cz a.s. a další</a>',
    });
}

function osmLayer() {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  });
}

// Mapy.com terms require their logo on the map when using their tiles.
const MapyLogo = L.Control.extend({
  options: { position: 'bottomleft' },
  onAdd() {
    const a = L.DomUtil.create('a', 'mapy-logo');
    a.href = 'https://mapy.com/';
    a.target = '_blank';
    a.rel = 'noopener';
    a.innerHTML = '<img src="https://api.mapy.com/img/api/logo.svg" alt="Mapy.com">';
    L.DomEvent.disableClickPropagation(a);
    return a;
  },
});

export function currentMapset() {
  return settings.mapyKey ? settings.mapset : 'osm';
}

export function applyTiles() {
  if (tileLayer) map.removeLayer(tileLayer);
  const key = settings.mapyKey;
  tileLayer = (key ? mapyLayer(settings.mapset, key) : osmLayer()).addTo(map);
  tileLayer.bringToBack();
  if (key && !logoControl) logoControl = new MapyLogo().addTo(map);
  if (!key && logoControl) { logoControl.remove(); logoControl = null; }
}

export function initMap() {
  let view = null;
  try { view = JSON.parse(localStorage.getItem('view')); } catch { /* ignore */ }

  map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
  }).setView(view ? [view.lat, view.lng] : CZ_CENTER, view ? view.zoom : CZ_ZOOM);

  map.attributionControl.setPrefix(false);

  map.on('moveend', () => {
    const c = map.getCenter();
    localStorage.setItem('view', JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
  });

  applyTiles();
  return map;
}

/* ---------------- my location ---------------- */

let watchId = null;
let posMarker = null;
let accCircle = null;
let followOnNextFix = false;

function onPosition(pos, banner) {
  const ll = [pos.coords.latitude, pos.coords.longitude];
  const acc = pos.coords.accuracy;
  if (!posMarker) {
    posMarker = L.marker(ll, {
      icon: L.divIcon({ className: 'me-dot', iconSize: [18, 18] }),
      interactive: false,
      keyboard: false,
    }).addTo(map);
    accCircle = L.circle(ll, { radius: acc, className: 'me-acc', interactive: false }).addTo(map);
  } else {
    posMarker.setLatLng(ll);
    accCircle.setLatLng(ll).setRadius(acc);
  }
  if (followOnNextFix) {
    followOnNextFix = false;
    map.setView(ll, Math.max(map.getZoom(), 14));
    banner(null);
  }
  document.getElementById('btn-locate').classList.add('active');
}

function onPositionError(err, banner) {
  banner(err.code === err.PERMISSION_DENIED ? t('loc_denied') : t('loc_failed'), 6000);
  followOnNextFix = false;
}

export function locate(banner) {
  followOnNextFix = true;
  if (posMarker) {
    // we already have a fix: jump right away, keep watching
    map.setView(posMarker.getLatLng(), Math.max(map.getZoom(), 14));
    followOnNextFix = false;
    return;
  }
  if (!('geolocation' in navigator)) { banner(t('loc_failed'), 4000); return; }
  banner(t('locating'));
  if (watchId === null) {
    watchId = navigator.geolocation.watchPosition(
      (p) => onPosition(p, banner),
      (e) => onPositionError(e, banner),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
  }
}

export function layerLabel(mapset) {
  return t(`set_${mapset}`);
}
