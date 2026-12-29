// Second round of the bulk import: the photos that have no position. They are
// shown by day, the likely place is suggested by the time they were taken, and
// the user adds them to a place or makes a new one with the cross on the map.
// Every step is saved at once, so nothing is lost when the user stops halfway.
import { t, getLang } from './i18n.js';
import * as store from './store.js';
import { importPhoto, originalSource } from './photos.js';
import { visitsOf, visitOfPhoto } from './visits.js';
import { mergeDay } from './merge.js';
import { placePhotos, reload } from './diary.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CLOSE_H = 3; // a photo with a place taken this many hours apart suggests that place

let banner;
let items = [];       // [{ file, takenAt, day, hint, on, rec, url }]
let fresh = new Set(); // ids of the places of this import, offered first
let chosen = new Map(); // card -> place id picked in its menu
let cards = [];
let trip = null;      // the trip chosen for this import
let busy = false;
let stopped = false;
let run = 0;

const isFull = (e) => e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
const dayOf = (x) => x?.slice(0, 10) || null;

function fmtDay(day) {
  if (!day) return t('bulk_no_date');
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getLang() === 'cs' ? 'cs-CZ' : 'en-GB',
    { day: 'numeric', month: 'numeric', year: 'numeric' });
}

// The photo record with its preview, made once: a retry keeps the same id.
function record(item) {
  item.rec ??= importPhoto(item.file).catch((e) => { item.rec = null; throw e; });
  return item.rec;
}

// day -> ids of the places visited that day
function placesByDay(places, photos) {
  const visited = new Set(places.filter((p) => p.status === 'visited').map((p) => p.id));
  const out = new Map();
  const add = (day, id) => { if (day && visited.has(id)) out.set(day, (out.get(day) || new Set()).add(id)); };
  places.forEach((p) => visitsOf(p).forEach((v) => add(v.date, p.id)));
  photos.forEach((ph) => add(dayOf(ph.takenAt), ph.placeId));
  return out;
}

// The place a photo was probably taken at: the only one of that day, or the
// one with a photo taken closest in time. Null when there is nothing to go by.
export function likelyPlace(takenAt, sameDay, photos) {
  if (!takenAt || !sameDay?.size) return null;
  if (sameDay.size === 1) return [...sameDay][0];
  let best = null;
  let gap = CLOSE_H * 36e5;
  for (const ph of photos) {
    if (!sameDay.has(ph.placeId) || dayOf(ph.takenAt) !== dayOf(takenAt)) continue;
    const d = Math.abs(Date.parse(ph.takenAt) - Date.parse(takenAt));
    if (d <= gap) { gap = d; best = ph.placeId; }
  }
  return best;
}

// photos: [{ file, takenAt }], placeIds: the places of this import, tripName: its trip
export async function startUnplaced(photos, placeIds = [], tripName = null) {
  if (!photos.length) return;
  try {
    await start(photos, placeIds, tripName);
  } catch (e) {
    console.error(e);
    photos.forEach((ph) => ph.file.release?.());
    items = [];
    close();
    banner(t('save_failed', e.message || e), 8000);
  }
}

async function start(photos, placeIds, tripName) {
  release();
  const mine = ++run;
  const [places, saved] = [await store.allPlaces(), await store.allPhotos()];
  if (mine !== run) { photos.forEach((ph) => ph.file.release?.()); return; }
  const byDay = placesByDay(places, saved);
  fresh = new Set(placeIds);
  trip = tripName;
  chosen = new Map();
  items = [...photos].sort((a, b) => (a.takenAt || '9999').localeCompare(b.takenAt || '9999')).map(({ file, takenAt }) => {
    const day = dayOf(takenAt);
    const hint = likelyPlace(takenAt, byDay.get(day), saved);
    return { file, takenAt: takenAt || null, day, hint, on: !!hint, rec: null, url: null };
  });
  await show();
  previews(mine);
}

async function show() {
  await render();
  document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  $('#sheet-unplaced').classList.remove('hidden');
}

// One card for each suggested place and day, then one for each day without a suggestion.
function makeCards() {
  const map = new Map();
  for (const item of items) {
    const key = `${item.day || ''}|${item.hint || ''}`;
    if (!map.has(key)) map.set(key, { key, day: item.day, hint: item.hint, items: [] });
    map.get(key).items.push(item);
  }
  return [...map.values()].sort((a, b) => !a.hint - !b.hint || (a.day || '9999').localeCompare(b.day || '9999'));
}

function placeMenu(card, places, byDay) {
  const picked = chosen.get(card.key) ?? card.hint ?? '';
  const option = (p) => `<option value="${esc(p.id)}"${p.id === picked ? ' selected' : ''}>${
    esc([p.name || t('unnamed'), p.status === 'wish' ? null : p.date && fmtDay(p.date)].filter(Boolean).join(' · '))}</option>`;
  const that = places.filter((p) => byDay.get(card.day)?.has(p.id));
  const now = places.filter((p) => !that.includes(p) && fresh.has(p.id));
  const rest = places.filter((p) => !that.includes(p) && !now.includes(p));
  const group = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.map(option).join('')}</optgroup>` : '');
  return `<option value="">${esc(t('shared_choose'))}</option>${
    group(t('un_same_day'), that)}${group(t('un_this_import'), now)}${group(t('shared_other'), rest)}`;
}

async function render() {
  const places = (await store.allPlaces()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const byDay = placesByDay(places, await store.allPhotos());
  const name = new Map(places.map((p) => [p.id, p.name || t('unnamed')]));
  items.forEach((x) => { if (x.hint && !name.has(x.hint)) { x.hint = null; x.on = false; } }); // deleted meanwhile
  cards = makeCards();
  $('#unplaced-info').textContent = t('un_info', items.length);
  $('#unplaced-list').innerHTML = cards.map((card, c) => `
    <section class="un-card" data-c="${c}">
      <div class="un-head">
        <div><b>${esc(card.hint ? t('un_likely', name.get(card.hint)) : fmtDay(card.day))}</b>
          ${card.hint ? `<small>${esc(fmtDay(card.day))}</small>` : ''}</div>
        <button type="button" class="btn-mini un-all"></button>
      </div>
      <div class="photo-grid">${card.items.map((x, i) => `
        <button type="button" class="ph un-photo" data-i="${i}" aria-label="${esc([t('photo'), x.takenAt?.slice(11, 16)].filter(Boolean).join(' '))}">${
  x.url ? `<img src="${x.url}" alt="">` : ''}${x.takenAt ? `<small>${esc(x.takenAt.slice(11, 16))}</small>` : ''}</button>`).join('')}</div>
      <select class="un-place" aria-label="${esc(t('shared_choose'))}">${placeMenu(card, places, byDay)}</select>
      <div class="un-actions">
        <button type="button" class="btn-secondary un-new">${esc(t('un_new'))}</button>
        <button type="button" class="btn-primary un-add"></button>
      </div>
    </section>`).join('');
  $('#unplaced-list').querySelectorAll('.un-card').forEach((el) => {
    const card = cards[Number(el.dataset.c)];
    el.querySelectorAll('.un-photo').forEach((b) => b.addEventListener('click', () => {
      const x = card.items[Number(b.dataset.i)];
      x.on = !x.on;
      update();
    }));
    el.querySelector('.un-all').addEventListener('click', () => {
      const on = !card.items.every((x) => x.on);
      card.items.forEach((x) => { x.on = on; });
      update();
    });
    el.querySelector('.un-place').addEventListener('change', (e) => { chosen.set(card.key, e.target.value); update(); });
    el.querySelector('.un-add').addEventListener('click', () => addTo(card, el.querySelector('.un-place').value));
    el.querySelector('.un-new').addEventListener('click', () => newPlace(card));
  });
  update();
}

// What changes with a tap: ticks, counts and which buttons work.
function update() {
  $('#unplaced-list').querySelectorAll('.un-card').forEach((el) => {
    const card = cards[Number(el.dataset.c)];
    const n = card.items.filter((x) => x.on).length;
    el.querySelectorAll('.un-photo').forEach((b) => {
      const { on } = card.items[Number(b.dataset.i)];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.disabled = busy;
    });
    el.querySelector('.un-all').textContent = t(n === card.items.length ? 'bulk_none' : 'bulk_all');
    el.querySelector('.un-add').textContent = t('un_add', n);
    el.querySelector('.un-add').disabled = busy || !n || !el.querySelector('.un-place').value;
    el.querySelector('.un-new').disabled = busy || !n;
    el.querySelector('.un-all').disabled = busy;
    el.querySelector('.un-place').disabled = busy;
  });
  $('#btn-unplaced-close').textContent = busy ? t('bulk_stop') : t('un_close', items.length);
}

// previews one at a time in the background
async function previews(mine) {
  for (const item of [...items]) {
    if (mine !== run) return;
    if (!items.includes(item)) continue;
    try {
      const { meta } = await record(item);
      if (mine !== run) return;
      if (!meta.thumb || !items.includes(item)) continue;
      item.url = URL.createObjectURL(meta.thumb);
      const c = cards.findIndex((card) => card.items.includes(item));
      const b = document.querySelector(`#unplaced-list [data-c="${c}"] [data-i="${cards[c]?.items.indexOf(item)}"]`);
      if (b && !b.querySelector('img')) b.insertAdjacentHTML('afterbegin', `<img src="${item.url}" alt="">`);
    } catch (e) {
      console.warn('no preview', item.file.name, e);
    }
  }
}

function drop(item) {
  items = items.filter((x) => x !== item);
  if (item.url) URL.revokeObjectURL(item.url);
}

// The visit of the place for photos of one day, added when there is none yet.
async function visitFor(placeId, day) {
  const place = await store.getPlace(placeId);
  if (!place) throw new Error(t('un_gone'));
  const photos = await store.photosFor(placeId);
  const visits = visitsOf(place);
  if (!day) return null; // sorted by the place itself
  const twin = place.status === 'visited' && photos.find((ph) => dayOf(ph.takenAt) === day);
  if (twin) return visits.length > 1 ? visitOfPhoto(twin, visits).id : null;
  const r = mergeDay(place, photos, day, trip);
  await store.joinPlaces(r.place, null, r.visitOf);
  return visitsOf(r.place).length > 1 ? r.visitId : null;
}

async function addTo(card, placeId) {
  const todo = card.items.filter((x) => x.on);
  if (busy || !todo.length || !placeId) return;
  busy = true;
  stopped = false;
  update();
  const bar = $('#unplaced-progress');
  const step = (n) => {
    bar.querySelector('progress').value = n / todo.length;
    bar.querySelector('span').textContent = t('un_saving', n, todo.length);
  };
  step(0);
  bar.classList.remove('hidden');
  let added = 0;
  let failed = 0;
  let trouble = null;
  try {
    let day; // the day visitId is for
    let visitId = null;
    for (const item of todo) {
      if (stopped) break;
      let photo;
      let source;
      try {
        photo = await record(item);
        source = await originalSource(photo.file); // one original in memory at a time
      } catch (e) {
        console.warn('photo cannot be read', e);
        failed++;
        step(added + failed);
        continue;
      }
      // the place gets its visit only once there is a photo for it
      if (item.day !== day) { visitId = await visitFor(placeId, item.day); day = item.day; }
      try {
        await store.addPhoto({ ...photo.meta, placeId, visitId }, source);
        drop(item);
        added++;
      } catch (e) {
        if (isFull(e)) throw e;
        console.warn('photo without position failed', e);
        failed++;
      }
      step(added + failed);
    }
  } catch (e) {
    console.error(e);
    trouble = isFull(e) ? t('storage_full') : t('save_failed', e.message || e);
  } finally {
    busy = false;
    bar.classList.add('hidden');
  }
  // the ones left out by the user were taken somewhere else
  if (!stopped && !trouble) card.items.filter((x) => !x.on).forEach((x) => { x.hint = null; });
  const name = (await store.getPlace(placeId))?.name || t('unnamed');
  banner([trouble, added ? t('un_added', added, name) : null, failed ? t('bulk_failed', failed) : null].filter(Boolean).join(' '), trouble ? 10000 : 4000);
  if (added) await reload(true);
  await next();
}

// Shows what is left, or closes when that was everything.
async function next() {
  if (items.length) await show(); else close();
}

async function newPlace(card) {
  const todo = card.items.filter((x) => x.on);
  if (busy || !todo.length) return;
  busy = true;
  update();
  const mine = run;
  let recs = [];
  try {
    banner(t('processing_photos', todo.length));
    for (const item of todo) recs.push(await record(item));
    banner(null);
  } catch (e) {
    console.error(e);
    banner(t('save_failed', e.message || e), 6000);
    recs = [];
  }
  const from = recs.length ? await placeNear(todo) : null;
  busy = false;
  update();
  if (!recs.length || mine !== run) return;
  $('#sheet-unplaced').classList.add('hidden');
  placePhotos(recs, { near: from, trip }, async () => {
    if (mine !== run) return;
    try {
      // saved, cancelled or only some of them: the diary knows
      const there = new Set((await store.allPhotos()).map((ph) => ph.id));
      todo.forEach((item, i) => { if (there.has(recs[i].meta.id)) drop(item); });
      if (todo.some((x) => !items.includes(x))) card.items.filter((x) => !x.on).forEach((x) => { x.hint = null; });
      await next();
    } catch (e) {
      console.error(e);
      $('#sheet-unplaced').classList.remove('hidden'); // as it was
      banner(t('save_failed', e.message || e), 8000);
    }
  });
}

// Where the user was closest in time that day: the map starts there.
async function placeNear(todo) {
  const [when] = todo.map((x) => x.takenAt).filter(Boolean);
  if (!when) return null;
  try {
    const away = (ph) => Math.abs(Date.parse(ph.takenAt) - Date.parse(when));
    const [near] = (await store.allPhotos()).filter((ph) => dayOf(ph.takenAt) === dayOf(when)).sort((a, b) => away(a) - away(b));
    return near ? await store.getPlace(near.placeId) : null;
  } catch (e) {
    console.warn('no place to start the map at', e);
    return null;
  }
}

// The app's copies of photos that were not added; the originals stay in the phone.
function release() {
  run++;
  items.forEach((x) => { x.file.release?.(); if (x.url) URL.revokeObjectURL(x.url); });
  items = [];
}

function close() {
  if (busy) { stopped = true; return; } // stops after the current photo
  release();
  cards = [];
  $('#sheet-unplaced').classList.add('hidden');
  $('#unplaced-list').innerHTML = '';
}

export function initUnplaced(theBanner) {
  banner = theBanner;
  $('#btn-unplaced-close').addEventListener('click', close);
}
