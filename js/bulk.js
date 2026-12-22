// Bulk import of old trips: read the position and date of many photos,
// group photos taken close together on the same day into places, let the
// user review the list, then create the places (with some or all photos).
import { t, getLang } from './i18n.js';
import * as store from './store.js';
import { readPhotoInfo, importPhoto, previewOf, originalSource, initPhotoInput } from './photos.js';
import { reverseGeocode } from './geo.js';
import { CATEGORIES, catLabel } from './categories.js';
import { allTrips, matchTrip } from './trips.js';
import { newVisit, visitFields } from './visits.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GROUP_RADIUS_M = 1000; // photos closer than this on the same day form one place
const DUPLICATE_M = 300;     // an existing place this close (same day) means "already on the map"

let banner;
let onDone;
let groups = [];
let keep = '3';      // photos kept per place: '0' | '1' | '3' | 'all'
let busy = false;
let cancelled = false;
let seq = 0;
let thumbUrls = [];
let picked = [];     // everything chosen for this import
const failed = new Set(); // of those, not saved because of an error

export function metres(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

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

// n photos spread over the day, always including the first
function pick(photos, n) {
  if (n >= photos.length) return photos;
  if (n <= 0) return [];
  if (n === 1) return [photos[0]];
  const step = (photos.length - 1) / (n - 1);
  return [...new Set(Array.from({ length: n }, (_, i) => photos[Math.round(i * step)]))];
}

const keepCount = () => (keep === 'all' ? Infinity : Number(keep));

function renderSize() {
  const sel = groups.filter((g) => g.on);
  const bytes = sel.reduce((sum, g) => sum + pick(g.photos, keepCount()).reduce((s, p) => s + (p.file.size || 0), 0), 0);
  $('#bulk-size').textContent = t('bulk_size', sel.length, bytes && bytes < 1e6 ? '< 1' : (bytes / 1e6).toFixed(0));
  $('#btn-bulk-import').disabled = !sel.length || busy;
  document.querySelectorAll('#seg-bulk-keep button').forEach((b) => b.classList.toggle('active', b.dataset.keep === keep));
}

function renderList() {
  const opts = (sel) => `<option value="">${esc(t('bulk_no_cat'))}</option>`
    + CATEGORIES.map((c) => `<option value="${c.id}"${sel === c.id ? ' selected' : ''}>${c.icon} ${esc(catLabel(c))}</option>`).join('');
  $('#bulk-list').innerHTML = groups.map((g, i) => g.done ? '' : `
    <li class="${g.on ? '' : 'off'}" data-i="${i}">
      <input type="checkbox" class="bk-on" ${g.on ? 'checked' : ''} aria-label="${esc(t('bulk_include'))}">
      <div class="bk-thumb">${g.thumbUrl ? `<img src="${g.thumbUrl}" alt="" loading="lazy" decoding="async">` : '📷'}</div>
      <div class="bk-main">
        <input type="text" class="bk-name" value="${esc(g.name)}" placeholder="${esc(t('bulk_name_ph'))}">
        <small>${esc(fmtDay(g.day))} · 📷 ${g.photos.length}${g.where ? ` · ${esc(g.where)}` : ''}${g.dupe ? ` · <b class="bk-dupe">${esc(t('bulk_dupe'))}</b>` : ''}</small>
        <select class="bk-cat">${opts(g.cat)}</select>
      </div>
    </li>`).join('');
  $('#bulk-list').querySelectorAll('li').forEach((li) => {
    const g = groups[Number(li.dataset.i)];
    li.querySelector('.bk-on').addEventListener('change', (e) => { g.on = e.target.checked; li.classList.toggle('off', !g.on); renderSize(); });
    li.querySelector('.bk-name').addEventListener('input', (e) => { g.name = e.target.value; g.nameEdited = true; });
    li.querySelector('.bk-cat').addEventListener('change', (e) => { g.cat = e.target.value || null; });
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
  li.querySelector('small').innerHTML = `${esc(fmtDay(g.day))} · 📷 ${g.photos.length}${g.where ? ` · ${esc(g.where)}` : ''}${g.dupe ? ` · <b class="bk-dupe">${esc(t('bulk_dupe'))}</b>` : ''}`;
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
  $('#bulk-list').innerHTML = '';
  $('#bulk-trip').value = '';
  $('#bulk-summary').textContent = t('bulk_reading', 0, files.length);
  $('#bulk-progress').classList.add('hidden');
  $('#btn-bulk-import').disabled = true;
  document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  $('#sheet-bulk').classList.remove('hidden');
  const withPos = [];
  let noPos = 0;
  for (let i = 0; i < files.length; i++) {
    const info = await readPhotoInfo(files[i]);
    if (mySeq !== seq) return;
    if (info.lat != null && info.lon != null && !(info.lat === 0 && info.lon === 0)) withPos.push({ file: files[i], ...info });
    else noPos++;
    if (i % 20 === 19) $('#bulk-summary').textContent = t('bulk_reading', i + 1, files.length);
  }
  groups = groupPhotos(withPos).map((g) => ({ ...g, on: true, name: '', cat: null }));
  // already on the map (e.g. imported before): leave unticked
  const existing = await store.allPlaces();
  $('#bulk-trips').replaceChildren(...allTrips(existing).map((x) => new Option('', x.name)));
  for (const g of groups) {
    g.dupe = existing.some((p) => p.status === 'visited' && p.date === g.day && metres(p, g) < DUPLICATE_M);
    if (g.dupe) g.on = false;
  }
  $('#bulk-summary').textContent = t('bulk_found', files.length, groups.length)
    + (noPos ? ' ' + t('bulk_no_pos', noPos) : '');
  renderList();
  enrich(mySeq);
}

async function runImport() {
  if (busy) return;
  const todo = groups.filter((g) => g.on && !g.done);
  if (!todo.length) return;
  busy = true;
  cancelled = false;
  $('#btn-bulk-cancel').textContent = t('bulk_stop');
  seq++; // stop the background lookups
  renderSize();
  const bar = $('#bulk-progress');
  bar.classList.remove('hidden');
  const n = keepCount();
  const total = todo.reduce((s, g) => s + 1 + pick(g.photos, n).length, 0);
  let done = 0;
  let created = 0;
  let failedPhotos = 0;
  let finished = false;
  const step = () => {
    done++;
    bar.querySelector('progress').value = done / total;
    bar.querySelector('span').textContent = t('bulk_progress', created, todo.length);
  };
  try {
    const trip = matchTrip(await store.allPlaces(), $('#bulk-trip').value) || null;
    for (const g of todo) {
      if (cancelled) break;
      if (!g.geo) g.geo = await reverseGeocode(g.lat, g.lon);
      const geo = g.geo || {};
      if (!g.nameEdited && !g.name && geo.name) g.name = geo.name;
      const chosen = pick(g.photos, n);
      // a retry after a failure continues the same place instead of creating another
      if (g.place && g.place.visits[0].trip !== trip) {
        g.place = await store.savePlace({ ...g.place, visits: [{ ...g.place.visits[0], trip }] });
      }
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
            await store.addPhoto({ ...rec.meta, placeId: saved.id }, await originalSource(ph.file));
            ph.saved = true;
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
        if (g.cover && saved.coverPhotoId !== g.cover) {
          g.place = await store.savePlace({ ...saved, coverPhotoId: g.cover });
        }
      }
      if (cancelled && chosen.some((ph) => !ph.saved)) break; // continues on the next import
      g.done = true;
      g.on = false;
    }
    banner(t('bulk_done', created) + (failedPhotos ? ' ' + t('bulk_failed', failedPhotos) : ''), 6000);
    finished = !cancelled;
    if (cancelled) renderList();
  } catch (e) {
    console.error(e);
    const full = e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
    banner((full ? t('storage_full') : t('save_failed', e.message || e)) + ' ' + t('bulk_done', created), 10000);
    renderList();
    enrich(++seq);
  } finally {
    busy = false;
    $('#btn-bulk-cancel').textContent = t('cancel');
    bar.classList.add('hidden');
    if (finished) close(true); else renderSize();
    if (created) await onDone();
  }
}

function close(imported = false) {
  if (busy) { cancelled = true; return; } // stop after the current photo
  seq++;
  $('#sheet-bulk').classList.add('hidden');
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
  dropPicked(!imported);
  groups = [];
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
  document.querySelectorAll('#seg-bulk-keep button').forEach((b) => b.addEventListener('click', () => {
    keep = b.dataset.keep;
    renderSize();
  }));
  $('#btn-bulk-all').addEventListener('click', () => { groups.forEach((g) => { if (!g.done && !g.dupe) g.on = true; }); renderList(); });
  $('#btn-bulk-none').addEventListener('click', () => { groups.forEach((g) => { g.on = false; }); renderList(); });
  $('#btn-bulk-import').addEventListener('click', runImport);
  $('#btn-bulk-cancel').addEventListener('click', () => close());
}
