// Bulk import of old trips: read the position and date of many photos,
// group photos taken close together on the same day into places, let the
// user review the list, then create the places with their photos. Importing the
// same photos again adds only the ones that are not in the diary yet.
import { t, getLang } from './i18n.js';
import * as store from './store.js';
import { readPhotoInfo, importPhoto, previewOf, originalSource, initPhotoInput } from './photos.js';
import { reverseGeocode, metres, NEAR_M } from './geo.js';
import { activeCats, catLabel } from './categories.js';
import { allTrips, fillTripMenu, initTripMenu, chosenTrip } from './trips.js';
import { mergeDay } from './merge.js';
import { startUnplaced } from './unplaced.js';
import { visitsOf, newVisit, visitFields, visitOfPhoto } from './visits.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GROUP_RADIUS_M = 1000; // photos closer than this on the same day form one place

let banner;
let onDone;
let groups = [];
let busy = false;
let cancelled = false;
let seq = 0;
let thumbUrls = [];
let unplaced = [];   // [{ file, takenAt }] without a position, for the second round
let picked = [];     // everything chosen for this import
const failed = new Set(); // of those, not saved because of an error

function fmtDay(day) {
  if (!day) return t('bulk_no_date');
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getLang() === 'cs' ? 'cs-CZ' : 'en-GB',
    { day: 'numeric', month: 'numeric', year: 'numeric' });
}

// photos: [{ file, takenAt, lat, lon }] with a position
export function groupPhotos(photos) {
  const sorted = [...photos].sort((a, b) => (a.takenAt || '~').localeCompare(b.takenAt || '~'));
  const out = [];
  for (const ph of sorted) {
    const day = ph.takenAt ? ph.takenAt.slice(0, 10) : null;
    let g = null;
    let best = GROUP_RADIUS_M;
    for (const x of out) {
      if (x.day !== day) continue;
      const d = metres(x, ph);
      if (d < best) { best = d; g = x; }
    }
    if (g) {
      g.photos.push(ph);
      // running centre of the group
      g.lat += (ph.lat - g.lat) / g.photos.length;
      g.lon += (ph.lon - g.lon) / g.photos.length;
    } else {
      out.push({ day, lat: ph.lat, lon: ph.lon, photos: [ph] });
    }
  }
  return out;
}

// Same moment and same file name: the photo is already saved. The time alone
// isn't enough, a burst has several photos in one second. Size decides only
// when a name is missing or says nothing; two files can be equally large.
const baseName = (n) => String(n || '').replace(/\.[^.]*$/, '').toLowerCase().replace(/^(photo|image)$/, '');
function samePhoto(saved, ph) {
  if ((saved.takenAt || null) !== (ph.takenAt || null)) return false;
  const [a, b] = [baseName(saved.name), baseName(ph.file.name)];
  const sameSize = !!saved.size && saved.size === ph.file.size;
  if (a && b) return a === b && (!!ph.takenAt || sameSize);
  return !!ph.takenAt && sameSize;
}

// the same photo can wait in the share inbox twice
function onlyOnce(photos) {
  const seen = new Set();
  return photos.filter((ph) => {
    const key = [ph.takenAt, baseName(ph.file.name), ph.file.size].join('|');
    return !ph.file.size || (!seen.has(key) && seen.add(key));
  });
}

// The photos that are not in the diary yet; the saved ones found go to matches.
function notSaved(photos, savedPhotos, matches = []) {
  const free = [...savedPhotos];
  return photos.filter((ph) => {
    const i = free.findIndex((x) => samePhoto(x, ph));
    if (i < 0) return true;
    matches.push(...free.splice(i, 1)); // each saved photo counts once
    return false;
  });
}

// Leaves out photos that are in the diary and finds the place the others belong
// to: the one that has photos of this group, or one here with a visit that day.
function matchExisting(g, places, savedPhotos) {
  const matches = [];
  g.photos = onlyOnce(g.photos);
  g.missing = notSaved(g.photos, savedPhotos.filter((x) => (x.takenAt?.slice(0, 10) || null) === g.day), matches);
  const votes = new Map();
  matches.forEach((x) => votes.set(x.placeId, (votes.get(x.placeId) || 0) + 1));
  const [best] = [...votes].sort((a, b) => b[1] - a[1]);
  g.target = (best && places.find((p) => p.id === best[0]))
    || places.filter((p) => p.status === 'visited' && g.day && visitsOf(p).some((v) => v.date === g.day) && metres(p, g) < NEAR_M)
      .sort((a, b) => metres(a, g) - metres(b, g))[0] || null;
  if (!g.target) return;
  const visits = visitsOf(g.target);
  const photo = matches.find((x) => x.placeId === g.target.id);
  g.visitId = (photo ? visitOfPhoto(photo, visits) : visits.find((v) => v.date === g.day)).id;
  g.name = g.target.name;
  g.nameEdited = true;
}

// Where else the photos of a new place could go: a place close by, or an
// earlier one in this import (the same spot on another day). The closest place
// is suggested, so the same spot doesn't end up on the map twice.
function offerNear(places) {
  groups.forEach((g, i) => {
    g.near = [];
    if (g.target) return;
    const near = places.map((p) => ({ place: p, d: metres(p, g) })).filter((x) => x.d < NEAR_M).sort((a, b) => a.d - b.d).slice(0, 5);
    const earlier = groups.slice(0, i).filter((x) => !x.target && !x.join)
      .map((x) => ({ group: x, d: metres(x, g) })).filter((x) => x.d < NEAR_M).sort((a, b) => a.d - b.d).slice(0, 5);
    g.near = [...near, ...earlier];
    g.join = g.near[0] || null;
  });
}

function nearLabel({ place, group, d }) {
  const m = `${Math.round(d / 10) * 10} m`;
  return place ? t('bulk_join', place.name || t('unnamed'), m) : t('bulk_join_day', fmtDay(group.day), m);
}

// The place chosen for a group, as it is now, or null when it should be a new one.
async function joinedPlace(g) {
  const { place, group } = g.join || {};
  const id = place?.id || group?.place?.id || group?.heir?.place?.id;
  const cur = id && await store.getPlaceRaw(id);
  if (cur && !cur.deletedAt) return cur;
  if (group && !group.heir?.place && !group.heir?.on) group.heir = g; // that one was not imported: this one stands in for it
  return null;
}

function renderSize() {
  const sel = groups.filter((g) => g.on);
  const bytes = sel.reduce((sum, g) => sum + g.missing.reduce((s, p) => s + (p.file.size || 0), 0), 0);
  $('#bulk-size').textContent = t('bulk_size', sel.length, bytes && bytes < 1e6 ? '< 1' : (bytes / 1e6).toFixed(0));
  // nothing to import, but there are photos to place: go on to them
  const onlyUnplaced = !sel.length && unplaced.length > 0;
  $('#btn-bulk-import').textContent = onlyUnplaced ? t('un_next', unplaced.length) : t('bulk_import');
  $('#btn-bulk-import').disabled = (!sel.length && !onlyUnplaced) || busy;
}

function groupInfo(g) {
  let state = '';
  if (g.target) state = g.missing.length ? t('bulk_adds', g.missing.length) : t('bulk_complete');
  return `${esc(fmtDay(g.day))} · 📷 ${g.photos.length}${g.where ? ` · ${esc(g.where)}` : ''}${state ? ` · <b class="bk-dupe">${esc(state)}</b>` : ''}`;
}

function renderList() {
  const opts = (sel) => `<option value="">${esc(t('bulk_no_cat'))}</option>`
    + activeCats().map((c) => `<option value="${c.id}"${sel === c.id ? ' selected' : ''}>${esc(c.icon)} ${esc(catLabel(c))}</option>`).join('');
  $('#bulk-list').innerHTML = groups.map((g, i) => g.done ? '' : `
    <li class="${g.on ? '' : 'off'}" data-i="${i}">
      <input type="checkbox" class="bk-on" ${g.on ? 'checked' : ''} aria-label="${esc(t('bulk_include'))}">
      <div class="bk-thumb">${g.thumbUrl ? `<img src="${g.thumbUrl}" alt="" loading="lazy" decoding="async">` : '📷'}</div>
      <div class="bk-main">
        <input type="text" class="bk-name${g.join ? ' hidden' : ''}" value="${esc(g.name)}" placeholder="${esc(t('bulk_name_ph'))}"${g.target ? ' readonly' : ''}>
        ${g.near.length ? `<select class="bk-join"${g.place ? ' disabled' : ''} aria-label="${esc(t('near_title'))}">${g.near.map((n, k) => `<option value="${k}"${g.join === n ? ' selected' : ''}>${esc(nearLabel(n))}</option>`).join('')}
          <option value=""${g.join ? '' : ' selected'}>${esc(t('near_new'))}</option></select>` : ''}
        <small>${groupInfo(g)}</small>
        ${g.target ? '' : `<select class="bk-cat${g.join ? ' hidden' : ''}">${opts(g.cat)}</select>`}
      </div>
    </li>`).join('');
  $('#bulk-list').querySelectorAll('li').forEach((li) => {
    const g = groups[Number(li.dataset.i)];
    li.querySelector('.bk-on').addEventListener('change', (e) => { g.on = e.target.checked; li.classList.toggle('off', !g.on); renderSize(); });
    li.querySelector('.bk-name').addEventListener('input', (e) => { g.name = e.target.value; g.nameEdited = true; });
    li.querySelector('.bk-join')?.addEventListener('change', (e) => {
      g.join = e.target.value === '' ? null : g.near[Number(e.target.value)];
      li.querySelectorAll('.bk-name, .bk-cat').forEach((x) => x.classList.toggle('hidden', !!g.join));
    });
    li.querySelector('.bk-cat')?.addEventListener('change', (e) => { g.cat = e.target.value || null; });
  });
  renderSize();
}

function updateRow(i) {
  const g = groups[i];
  const li = document.querySelector(`#bulk-list li[data-i="${i}"]`);
  if (!li) return;
  if (g.thumbUrl) li.querySelector('.bk-thumb').innerHTML = `<img src="${g.thumbUrl}" alt="" loading="lazy" decoding="async">`;
  const name = li.querySelector('.bk-name');
  if (!g.nameEdited && document.activeElement !== name) name.value = g.name;
  li.querySelector('small').innerHTML = groupInfo(g);
}

// previews and place names, one group at a time, in the background
async function enrich(mySeq) {
  for (let i = 0; i < groups.length; i++) {
    if (mySeq !== seq) return;
    const g = groups[i];
    try {
      const thumb = await previewOf(g.photos[0].file);
      if (mySeq !== seq) return;
      if (thumb) { g.thumbUrl = URL.createObjectURL(thumb); thumbUrls.push(g.thumbUrl); }
    } catch { /* no preview */ }
    const geo = await reverseGeocode(g.lat, g.lon);
    if (mySeq !== seq) return;
    g.geo = geo;
    if (!g.nameEdited && geo.name) g.name = geo.name;
    g.where = [geo.municipality !== geo.name ? geo.municipality : null, geo.region].filter(Boolean).join(', ');
    updateRow(i);
  }
}

export async function startBulk(files) {
  if (!files.length || busy) return;
  const mySeq = ++seq;
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  dropPicked();
  picked = files;
  groups = [];
  unplaced = [];
  $('#btn-bulk-import').textContent = t('bulk_import');
  $('#bulk-list').innerHTML = '';
  $('#bulk-summary').textContent = t('bulk_reading', 0, files.length);
  $('#bulk-progress').classList.add('hidden');
  $('#btn-bulk-import').disabled = true;
  document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  $('#sheet-bulk').classList.remove('hidden');
  // filled once, so a choice made while the photos are being read stays
  fillTripMenu($('#bulk-trip'), $('#bulk-trip-new'), allTrips(await store.allPlaces()).map((x) => x.name));
  if (mySeq !== seq) return;
  const withPos = [];
  const noPos = [];
  for (let i = 0; i < files.length; i++) {
    const info = await readPhotoInfo(files[i]);
    if (mySeq !== seq) return;
    if (info.lat != null && info.lon != null && !(info.lat === 0 && info.lon === 0)) withPos.push({ file: files[i], ...info });
    else noPos.push({ file: files[i], takenAt: info.takenAt });
    if (i % 20 === 19) $('#bulk-summary').textContent = t('bulk_reading', i + 1, files.length);
  }
  groups = groupPhotos(withPos).map((g) => ({ ...g, on: true, name: '', cat: null, near: [], join: null }));
  const existing = await store.allPlaces();
  const savedPhotos = await store.allPhotos();
  if (mySeq !== seq) return;
  unplaced = notSaved(onlyOnce(noPos), savedPhotos);
  if (!groups.length && unplaced.length) { await finish(); return; }
  for (const g of groups) {
    matchExisting(g, existing, savedPhotos);
    if (!g.missing.length) g.on = false; // everything is saved already
  }
  offerNear(existing);
  $('#bulk-summary').textContent = t('bulk_found', files.length, groups.length)
    + (unplaced.length ? ' ' + t('bulk_no_pos', unplaced.length) : '')
    + (noPos.length > unplaced.length ? ' ' + t('bulk_no_pos_saved', noPos.length - unplaced.length) : '');
  renderList();
  enrich(mySeq);
}

// Puts a place that already exists into the trip; no name leaves it as it is.
async function joinTrip(g, trip) {
  if (g.place.status === 'wish') return;
  const visits = visitsOf(g.place);
  const there = g.target || g.joined; // the place was on the map before
  const id = there ? g.visitId : visits[0].id;
  if ((!trip && there) || !visits.some((v) => v.id === id && v.trip !== trip)) return;
  g.place = await store.savePlace({ ...g.place, ...visitFields(visits.map((v) => (v.id === id ? { ...v, trip } : v))) });
}

async function runImport() {
  if (busy) return;
  const todo = groups.filter((g) => g.on && !g.done);
  if (!todo.length) { if (unplaced.length) finish(); return; }
  busy = true;
  cancelled = false;
  $('#btn-bulk-cancel').textContent = t('bulk_stop');
  seq++; // stop the background lookups
  renderSize();
  const bar = $('#bulk-progress');
  bar.classList.remove('hidden');
  const total = todo.reduce((s, g) => s + 1 + g.missing.length, 0);
  let done = 0;
  let created = 0;
  let added = 0;
  let failedPhotos = 0;
  let finished = false;
  const step = () => {
    done++;
    bar.querySelector('progress').value = done / total;
    bar.querySelector('span').textContent = t('bulk_progress', todo.filter((g) => g.done).length, todo.length);
  };
  try {
    const trip = chosenTrip($('#bulk-trip'), $('#bulk-trip-new'), await store.allPlaces());
    for (const g of todo) {
      if (cancelled) break;
      if (g.place) { // continued after a stop: the place may have got another visit since
        const cur = await store.getPlaceRaw(g.place.id);
        if (cur && !cur.deletedAt) g.place = cur;
      }
      if (!g.place && !g.target) {
        const near = await joinedPlace(g);
        if (near) {
          const { place, visitOf, visitId } = mergeDay(near, await store.photosFor(near.id), g.day, trip);
          await store.joinPlaces(place, null, visitOf);
          Object.assign(g, { place, visitId, joined: true });
        }
      }
      if (!g.geo && !g.target && !g.joined) g.geo = await reverseGeocode(g.lat, g.lon);
      const geo = g.geo || {};
      if (!g.nameEdited && !g.name && geo.name) g.name = geo.name;
      const chosen = g.missing;
      // a retry after a failure continues the same place instead of creating another
      if (g.target && !g.place) {
        const cur = await store.getPlaceRaw(g.target.id); // may have changed since the list was made
        if (cur && !cur.deletedAt) g.place = cur; else g.target = null;
      }
      if (g.place) await joinTrip(g, trip);
      const visitId = (g.target || g.joined) && visitsOf(g.place).length > 1 ? g.visitId : null;
      const saved = g.place || await store.savePlace({
        lat: Math.round(g.lat * 1e6) / 1e6,
        lon: Math.round(g.lon * 1e6) / 1e6,
        status: 'visited',
        ...visitFields([{ ...newVisit(g.day), trip }]),
        name: (g.name || '').trim() || geo.municipality || fmtDay(g.day),
        notes: '',
        categories: g.cat ? [g.cat] : [],
        municipality: geo.municipality || null,
        region: geo.region || null,
        district: geo.district || null,
        regions: geo.regions || [],
        country: geo.country || null,
        countryCode: geo.countryCode || null,
        coverPhotoId: null,
      });
      if (!g.place) { g.place = saved; created++; }
      step();
      try {
        for (const ph of chosen) {
          if (ph.saved) continue;
          if (cancelled) break;
          try {
            const rec = ph.rec ??= await importPhoto(ph.file); // a retry keeps the same id
            // one original in memory at a time
            await store.addPhoto({ ...rec.meta, placeId: saved.id, visitId }, await originalSource(ph.file));
            ph.saved = true;
            added++;
            failed.delete(ph.file);
            if (!g.cover && rec.meta.thumb) g.cover = rec.meta.id;
          } catch (e) {
            if (e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''))) throw e;
            console.warn('bulk photo failed', e);
            failedPhotos++;
            failed.add(ph.file);
          }
          step();
        }
      } finally {
        if (g.cover && !g.target && !saved.coverPhotoId) {
          g.place = await store.savePlace({ ...saved, coverPhotoId: g.cover });
        }
      }
      if (cancelled && chosen.some((ph) => !ph.saved)) break; // continues on the next import
      g.done = true;
      g.on = false;
    }
    banner(t('bulk_done', created, added) + (failedPhotos ? ' ' + t('bulk_failed', failedPhotos) : ''), 6000);
    finished = !cancelled;
    if (cancelled) renderList();
  } catch (e) {
    console.error(e);
    const full = e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
    banner((full ? t('storage_full') : t('save_failed', e.message || e)) + ' ' + t('bulk_done', created, added), 10000);
    renderList();
    enrich(++seq);
  } finally {
    busy = false;
    $('#btn-bulk-cancel').textContent = t('cancel');
    bar.classList.add('hidden');
    const places = groups.map((g) => g.place?.id).filter(Boolean);
    const rest = finished ? takeUnplaced() : [];
    const trip = finished && rest.length ? await tripChosen() : null;
    if (finished) close(true); else renderSize();
    try {
      if (created || added || todo.some((g) => g.place)) await onDone(created + added > 0);
    } finally {
      await startUnplaced(rest, places, trip);
    }
  }
}

const tripChosen = async () => {
  try {
    return chosenTrip($('#bulk-trip'), $('#bulk-trip-new'), await store.allPlaces()) || null;
  } catch (e) {
    console.warn('no trip', e);
    return null;
  }
};

// The photos without a position now belong to the second round.
function takeUnplaced() {
  const rest = unplaced;
  unplaced = [];
  picked = picked.filter((f) => !rest.some((ph) => ph.file === f));
  return rest;
}

// Nothing to import here: straight to the second round.
async function finish() {
  const trip = await tripChosen();
  const rest = takeUnplaced();
  const places = groups.map((g) => (g.place || g.target)?.id).filter(Boolean);
  close();
  await startUnplaced(rest, places, trip);
}

function close(imported = false) {
  if (busy) { cancelled = true; return; } // stop after the current photo
  seq++;
  $('#sheet-bulk').classList.add('hidden');
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  dropPicked(!imported);
  groups = [];
  unplaced = [];
  $('#bulk-list').innerHTML = '';
}

// The app's copies of photos that were not imported (saved ones have moved).
// After a cancel, photos from the share menu keep waiting.
function dropPicked(cancelled = true) {
  picked.forEach((f) => (cancelled || failed.has(f) ? f.release?.() : f.discard?.()));
  failed.clear();
  picked = [];
}

export function initBulk(theBanner, done) {
  banner = theBanner;
  onDone = done;
  initPhotoInput($('#bulk-input'), {
    onPicked: startBulk,
    onProgress: (n, total) => banner(total ? t('picking_photos', n, total) : null),
    onFailed: (n) => banner(t('pick_failed', n), 6000),
  });
  initTripMenu($('#bulk-trip'), $('#bulk-trip-new'));
  $('#btn-bulk-all').addEventListener('click', () => { groups.forEach((g) => { if (!g.done && g.missing.length) g.on = true; }); renderList(); });
  $('#btn-bulk-none').addEventListener('click', () => { groups.forEach((g) => { g.on = false; }); renderList(); });
  $('#btn-bulk-import').addEventListener('click', runImport);
  $('#btn-bulk-cancel').addEventListener('click', () => close());
}
