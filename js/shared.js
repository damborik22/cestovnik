// Photos sent to the app from the share menu ("Share > Cestovník" in Photos).
// The share extension only stores them; here the user says what they are:
// a new place, several places, or an addition to an existing one.
import { t } from './i18n.js';
import * as store from './store.js';
import { sharedIds, takeShared } from './files.js';
import { readPhotoInfo } from './photos.js';
import { addFromPhotos, addPhotosToPlace } from './diary.js';
import { startBulk, groupPhotos } from './bulk.js';
import { metres } from './geo.js';

const $ = (sel) => document.querySelector(sel);
const NEAR_M = 2000;

let banner;
let photos = [];
let urls = [];
let busy = false;
let asked = new Set(); // already offered: ask again when another arrives or the app is reopened

// Something else is open: never interrupt it.
const occupied = () => !!document.querySelector('.sheet:not(.hidden), #viewer:not(.hidden)')
  || document.body.classList.contains('picking') || document.body.classList.contains('moving');

async function check() {
  if (busy || document.visibilityState !== 'visible' || occupied()) return;
  busy = true;
  try {
    const ids = await sharedIds();
    if (ids.every((id) => asked.has(id))) return;
    const r = await takeShared((i, total) => banner(t('picking_photos', i, total)));
    banner(r.failed ? t('pick_failed', r.failed) : null, r.failed ? 6000 : 0);
    if (occupied()) { r.photos.forEach((p) => p.release()); return; } // opened meanwhile
    asked = new Set([...ids, ...r.photos.map((p) => p.shared)]);
    if (!r.photos.length) return;
    photos = r.photos;
    await show();
  } catch (e) {
    console.error('shared photos', e);
    banner(null);
    photos.forEach((p) => p.release());
    photos = [];
  } finally {
    busy = photos.length > 0; // until the user has chosen
  }
}

async function show() {
  const infos = await Promise.all(photos.map(readPhotoInfo));
  const located = infos.filter((x) => x.lat != null);
  $('#shared-title').textContent = t('shared_title', photos.length);

  urls = photos.slice(0, 8).filter((p) => p.thumb).map((p) => URL.createObjectURL(p.thumb));
  $('#shared-photos').replaceChildren(...urls.map((u) => {
    const box = document.createElement('div');
    box.className = 'ph';
    const img = document.createElement('img');
    img.src = u;
    img.alt = '';
    box.append(img);
    return box;
  }));

  // several trips at once: the bulk import sorts them (it needs positions)
  const groups = located.length === infos.length ? groupPhotos(located).length : 1;
  $('#btn-shared-split').classList.toggle('hidden', groups < 2);
  $('#btn-shared-split').textContent = t('shared_split', groups);

  const places = await store.allPlaces();
  $('#shared-existing').classList.toggle('hidden', !places.length);
  const away = (p) => Math.min(Infinity, ...located.map((x) => metres(p, x)));
  const near = places.map((p) => ({ p, d: away(p) })).filter((x) => x.d < NEAR_M).sort((a, b) => a.d - b.d).map((x) => x.p);
  const rest = places.filter((p) => !near.includes(p)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const group = (label, list) => {
    const g = document.createElement('optgroup');
    g.label = label;
    g.append(...list.map((p) => new Option([p.name || t('unnamed'), p.status === 'wish' ? null : p.date].filter(Boolean).join(' · '), p.id)));
    return g;
  };
  $('#shared-place').replaceChildren(new Option(t('shared_choose'), ''),
    ...(near.length ? [group(t('shared_near'), near)] : []),
    ...(rest.length ? [group(t('shared_other'), rest)] : []));

  $('#sheet-shared').classList.remove('hidden');
}

// Closes the sheet and hands the photos over to what the user chose.
function finish(next) {
  const list = photos;
  photos = [];
  busy = false;
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  $('#sheet-shared').classList.add('hidden');
  next(list);
}

export function initShared(theBanner) {
  banner = theBanner;
  $('#btn-shared-new').addEventListener('click', () => finish(addFromPhotos));
  $('#btn-shared-split').addEventListener('click', () => finish(startBulk));
  $('#shared-place').addEventListener('change', (e) => {
    const id = e.target.value;
    if (id) finish((list) => addPhotosToPlace(id, list));
  });
  $('#btn-shared-later').addEventListener('click', () => finish((list) => list.forEach((p) => p.release())));
  $('#btn-shared-discard').addEventListener('click', () => finish((list) => list.forEach((p) => p.discard())));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') asked.clear(); else check();
  });
  setInterval(check, 5000); // also once another sheet has been closed
  check();
}
