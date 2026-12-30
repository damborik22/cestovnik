// The travel diary: pins, place detail, editor, photo viewer, list and search.
import { t, getLang } from './i18n.js';
import * as store from './store.js';
import { importPhoto, makeThumb, initPhotoInput, originalSource } from './photos.js';
import { reverseGeocode, searchPlaces, searchOsm, plain, sameSpot, parseCoords, metres, NEAR_M } from './geo.js';
import { renderStats, czRegionOf, czRegionLabel, regionGroup, CZ_REGIONS } from './stats.js';
import { allTrips, allVisits, inTrip, matchTrip, cleanTrip, saveTrip, fillTripMenu, initTripMenu, chosenTrip } from './trips.js';
import { visitsOf, storedVisits, newVisit, visitFields, sortVisits, yearsOf, visitOfPhoto, daysApart, GAP_DAYS } from './visits.js';
import { mergePlaces } from './merge.js';
import { activeCats, NO_CATEGORY, placeCats, catLabel, catStyle, catIcon, category } from './categories.js';

/* global L */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let map;
let banner;
let places = [];
let summary = new Map();    // placeId -> { thumb, count }
const markers = new Map();  // placeId -> L.Marker
let pinUrls = [];           // object URLs used by pins (revoked on refresh)
let filter = 'all';
// What is switched off in the filter: categories (ids, plus NONE for places
// without one) and the statuses ('_visited', '_wish').
// Kept on the phone so the map looks the same next time.
const NONE = NO_CATEGORY.id;
const STATUSES = ['visited', 'wish'];
let hiddenCats = new Set();
try {
  const ok = new Set([...activeCats().map((c) => c.id), NONE, ...STATUSES.map((s) => `_${s}`)]);
  hiddenCats = new Set((JSON.parse(localStorage.getItem('hiddenCats') || '[]') || []).filter((id) => ok.has(id)));
} catch { /* bad value: show everything */ }
function saveHidden() { localStorage.setItem('hiddenCats', JSON.stringify([...hiddenCats])); }

function inCat(p) {
  const ids = (p.categories || []).filter((id) => category(id));
  return ids.length ? ids.some((id) => !hiddenCats.has(id)) : !hiddenCats.has(NONE);
}

// The year shown on the map and in the list: '' = any, '2026', or 'none' for
// places without a date. Not kept, so the app always starts with every year.
let year = '';
const inYear = (r) => !year || r.years.includes(year); // r: { years: [...] }

// The trip shown on the map on its own, or null. It overrides the filter.
let tripOnMap = null;
const passes = (p) => inCat(p) && !hiddenCats.has(`_${p.status}`);
const onMap = (p) => (tripOnMap ? inTrip(p, tripOnMap) : passes(p) && inYear({ years: yearsOf(p) }));

/* ---------------- helpers ---------------- */

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(getLang() === 'cs' ? 'cs-CZ' : 'en-GB',
    { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtRange(from, to) {
  return from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
}

// "12 May 2024", or "3× (2023, 2024, 2025)" for a place visited more often.
function visitDates(p) {
  const visits = visitsOf(p);
  const n = visits.length;
  if (n < 2) return visits[0].date ? fmtDate(visits[0].date) : '';
  const years = yearsOf(p).filter((y) => y !== 'none');
  return `${n}×${years.length ? ` (${years.join(', ')})` : ''}`;
}

function regionLine(p) {
  return [p.municipality !== p.name ? p.municipality : null, czRegionLabel(p, getLang()) || p.region,
    p.countryCode && p.countryCode !== 'CZ' ? p.country : null].filter(Boolean).join(', ');
}

function openSheet(id) {
  if (id !== '#sheet-near' && nearDone) answerNear(null); // the question is no longer on screen
  document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  $(id).classList.remove('hidden');
}
function closeSheet(id) { $(id).classList.add('hidden'); }

// An object URL that is revoked on the next redraw. A missing thumbnail
// (the photo couldn't be decoded) gives an empty image.
function tracked(urls, blob) {
  if (!blob) return 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
}

/* ---------------- pins ---------------- */

// Zoomed out further than this, pins would cover each other: dots instead (CSS).
const PINS_FROM_ZOOM = 10;
const pinsOrDots = () => map.getContainer().classList.toggle('dots', map.getZoom() < PINS_FROM_ZOOM);

async function refresh() {
  places = await store.allPlaces();
  summary = await store.photoSummary(places);
  const shownTrip = tripOnMap && places.filter((p) => inTrip(p, tripOnMap)).length;
  if (!shownTrip) tripOnMap = null;
  if (!places.some((p) => inYear({ years: yearsOf(p) }))) year = '';
  pinUrls.forEach((u) => URL.revokeObjectURL(u));
  pinUrls = [];
  markers.forEach((m) => m.remove());
  markers.clear();
  for (const p of places) {
    const thumb = summary.get(p.id)?.thumb;
    if (!onMap(p)) continue;
    // the circle takes the colour of the main category (visited places show their photo)
    const main = placeCats(p)[0];
    const inner = thumb
      ? `<img src="${tracked(pinUrls, thumb)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'dot'}))">`
      : main ? `<span class="pin-icon">${catIcon(main)}</span>`
        : (p.status === 'wish' ? '<span>★</span>' : '<i class="dot"></i>');
    const icon = L.divIcon({
      className: `pin pin-${p.status} pin-cat`,
      html: `<div class="pin-body" style="${catStyle(main || NO_CATEGORY)}">${inner}</div>`,
      iconSize: [36, 44],
      iconAnchor: [18, 42],
    });
    const m = L.marker([p.lat, p.lon], { icon, title: p.name, riseOnHover: true })
      .addTo(map)
      .on('click', () => { if (!moving) showPlace(p.id); });
    markers.set(p.id, m);
  }
  $('#trip-bar').classList.toggle('hidden', !tripOnMap && !year);
  $('#trip-bar-name').textContent = tripOnMap ? `🧭 ${tripOnMap} (${shownTrip})`
    : year ? `📅 ${yearLabel(year)} (${markers.size})` : '';
  if (!$('#list-panel').classList.contains('hidden')) renderList();
  const filtered = hiddenCats.size > 0 || !!year;
  $('#btn-list').classList.toggle('filtered', filtered);
  $('#btn-filter').classList.toggle('filtered', filtered);
  if (!$('#sheet-filter').classList.contains('hidden')) renderFilter();
}

/* ---------------- place detail ---------------- */

let detailUrls = [];
let viewerPhotos = [];
let viewerIndex = 0;
let viewerUrl = null;

async function showPlace(id) {
  if (moving) return;
  const p = await store.getPlace(id);
  if (!p) return;
  if (!onMap(p)) {
    tripOnMap = null;
    reveal(p);
    await refresh();
  }
  const photos = await store.photosFor(id);
  detailUrls.forEach((u) => URL.revokeObjectURL(u));
  detailUrls = [];
  // newest visit first; a place visited once looks as it always did
  const all = visitsOf(p);
  const visits = sortVisits(all).reverse().map((v) => ({ ...v, photos: photos.filter((ph) => visitOfPhoto(ph, all).id === v.id) }));
  viewerPhotos = visits.flatMap((v) => v.photos);

  const el = $('#detail-body');
  el.innerHTML = `
    <div class="detail-head">
      <span class="chip chip-${p.status}">${p.status === 'wish' ? t('status_wish') : t('status_visited')}</span>
      ${placeCats(p).map((c) => `<span class="chip chip-cat" style="${catStyle(c)}">${catIcon(c)} ${esc(catLabel(c))}</span>`).join('')}
      <h2>${esc(p.name) || t('unnamed')}</h2>
      <p class="muted">${esc([visitDates(p), regionLine(p)].filter(Boolean).join(' · '))}</p>
    </div>
    ${p.notes ? `<p class="notes">${esc(p.notes).replace(/\n/g, '<br>')}</p>` : ''}
    ${visits.map((v) => `
      ${visits.length > 1 ? `<h3 class="visit-head">${v.date ? esc(fmtDate(v.date)) : t('year_none')}</h3>` : ''}
      ${v.trip ? `<button type="button" class="trip-link" data-trip="${esc(v.trip)}">🧭 ${esc(v.trip)} ›</button>` : ''}
      ${v.note ? `<p class="notes">${esc(v.note).replace(/\n/g, '<br>')}</p>` : ''}
      ${v.photos.length ? `<div class="photo-grid">${v.photos.map((ph) => `
        <button class="ph" data-i="${viewerPhotos.indexOf(ph)}"><img src="${tracked(detailUrls, ph.thumb)}" alt=""></button>`).join('')}
      </div>` : ''}`).join('')}
  `;
  el.querySelectorAll('.trip-link').forEach((b) => b.addEventListener('click', () => showTrip(b.dataset.trip)));
  el.querySelectorAll('.ph').forEach((b) => b.addEventListener('click', () => openViewer(Number(b.dataset.i))));
  $('#btn-detail-edit').onclick = () => openEditor(p, photos);
  $('#btn-detail-merge').classList.toggle('hidden', places.length < 2);
  $('#btn-detail-merge').onclick = () => openMerge(p);
  $('#btn-detail-nav').href = `https://mapy.com/fnc/v1/route?end=${p.lon},${p.lat}&routeType=car_fast&navigate=true`;
  openSheet('#sheet-detail');
  map.panTo([p.lat, p.lon]);
}

/* ---------------- merging two places ---------------- */

let mergeInto = null; // the place that stays
let mergeUrls = [];
let merging = false;

const fmtDistance = (m) => {
  const n = m < 995 ? Math.round(m / 10) * 10 : m / 1000;
  return m < 995 ? `${n} m` : `${n.toLocaleString(getLang() === 'cs' ? 'cs-CZ' : 'en-GB', { maximumFractionDigits: m < 9950 ? 1 : 0 })} km`;
};

function openMerge(p) {
  mergeInto = p;
  $('#merge-info').textContent = t('merge_info', p.name || t('unnamed'));
  $('#merge-find').value = '';
  renderMerge();
  openSheet('#sheet-merge');
}

// The other places, the closest first.
function renderMerge() {
  mergeUrls.forEach((u) => URL.revokeObjectURL(u));
  mergeUrls = [];
  const q = $('#merge-find').value.trim().toLowerCase();
  const list = places.filter((p) => p.id !== mergeInto.id && `${p.name} ${regionLine(p)}`.toLowerCase().includes(q))
    .map((p) => ({ p, d: metres(mergeInto, p) })).sort((a, b) => a.d - b.d);
  const ul = $('#merge-list');
  ul.innerHTML = list.map(({ p, d }) => placeRow(p, mergeUrls, `<span class="li-count">${fmtDistance(d)}</span>`)).join('')
    || `<li class="empty">${t('list_no_match')}</li>`;
  ul.querySelectorAll('li[data-id]').forEach((li) => li.addEventListener('click', () => mergeWith(li.dataset.id)));
}

async function mergeWith(id) {
  if (merging) return;
  merging = true;
  try {
    const [a, b] = [await store.getPlace(mergeInto.id), await store.getPlace(id)];
    if (!a || !b) return;
    if (!window.confirm(t('merge_confirm', b.name || t('unnamed'), a.name || t('unnamed')))) return;
    const { place, visitOf } = mergePlaces(a, await store.photosFor(a.id), b, await store.photosFor(b.id));
    await store.joinPlaces(place, b.id, visitOf);
    await refresh();
    await showPlace(a.id);
    banner(t('merge_done'), 4000);
  } catch (e) {
    console.error(e);
    banner(t('save_failed', e.message || e), 6000);
  } finally {
    merging = false;
  }
}

/* ---------------- photo viewer (full-size originals) ---------------- */

function openViewer(i) {
  viewerIndex = i;
  $('#viewer').classList.remove('hidden');
  showViewerPhoto();
}

async function showViewerPhoto() {
  const ph = viewerPhotos[viewerIndex];
  if (!ph) return;
  const idx = viewerIndex;
  if (viewerUrl) URL.revokeObjectURL(viewerUrl);
  viewerUrl = null;
  // show the thumbnail at once, then swap in the full-size original
  $('#viewer-img').src = tracked(detailUrls, ph.thumb);
  const blob = await store.getOriginal(ph.id);
  if (!blob || idx !== viewerIndex || $('#viewer').classList.contains('hidden')) return;
  viewerUrl = URL.createObjectURL(blob);
  const url = viewerUrl;
  const full = new Image();
  full.src = url;
  // some formats (RAW, or HEIC outside Apple devices) can't be shown: the
  // preview stays
  full.decode().then(() => { if (viewerUrl === url) $('#viewer-img').src = url; })
    .catch(() => { if (viewerUrl === url) console.warn('original cannot be shown', ph.name, blob.type); });
  $('#viewer-count').textContent = `${viewerIndex + 1} / ${viewerPhotos.length}`;
  $('#viewer-date').textContent = ph.takenAt ? fmtDate(ph.takenAt) : '';
}

function stepViewer(d) {
  const n = viewerPhotos.length;
  if (n < 2) return;
  viewerIndex = (viewerIndex + d + n) % n;
  showViewerPhoto();
}

function closeViewer() {
  $('#viewer').classList.add('hidden');
  $('#viewer-img').removeAttribute('src');
  if (viewerUrl) URL.revokeObjectURL(viewerUrl);
  viewerUrl = null;
}

function initViewer() {
  $('#viewer-close').addEventListener('click', closeViewer);
  $('#viewer-prev').addEventListener('click', () => stepViewer(-1));
  $('#viewer-next').addEventListener('click', () => stepViewer(1));
  let x0 = null;
  const v = $('#viewer');
  v.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  v.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) stepViewer(dx < 0 ? 1 : -1);
    x0 = null;
  });
}

/* ---------------- editor ---------------- */

let draft = null;          // place being edited
let draftPhotos = [];      // [{ id, thumb, takenAt, file?, meta?, isNew, removed }]
let draftCats = [];        // category ids, main one first
let draftVisits = [];      // [{ id, date, trip, note }]
let autoDated = false;     // the date is today only because the place was just marked as visited
let draftVisit = null;     // the one of them the fields and photos are showing
let draftUrls = [];
let saving = false;

// The cover: the starred photo, or the earliest one until a star is given.
function coverId() {
  const kept = draftPhotos.filter((ph) => !ph.removed);
  if (kept.some((ph) => ph.id === draft.coverPhotoId)) return draft.coverPhotoId;
  const early = [...kept].sort((a, b) => (a.takenAt || '~').localeCompare(b.takenAt || '~'));
  return (early.find((ph) => ph.thumb) || early[0])?.id || null; // same choice as store.photoSummary
}

function renderDraftPhotos() {
  draftUrls.forEach((u) => URL.revokeObjectURL(u));
  draftUrls = [];
  const grid = $('#edit-photos');
  const cover = coverId();
  const several = draftPhotos.filter((ph) => !ph.removed).length > 1;
  const here = (ph) => isWish() || visitOfPhoto(ph, draftVisits) === draftVisit;
  $('#edit-cover-hint').classList.toggle('hidden', !several);
  grid.innerHTML = draftPhotos.map((ph, i) => ph.removed || !here(ph) ? '' : `
    <div class="ph"><img src="${tracked(draftUrls, ph.thumb)}" alt="">
      ${ph.isNew && ph.meta && ph.meta.lat == null ? `<span class="no-gps" title="${t('no_gps_badge')}">⚠︎ GPS</span>` : ''}
      ${several ? `<button type="button" class="ph-star${ph.id === cover ? ' on' : ''}" data-i="${i}"
        aria-label="${t('cover_photo')}" aria-pressed="${ph.id === cover}">${ph.id === cover ? '★' : '☆'}</button>` : ''}
      <button class="ph-del" data-i="${i}" aria-label="${t('remove')}">✕</button></div>`).join('');
  // warn when newly added photos carry no position
  const fresh = draftPhotos.filter((ph) => ph.isNew && !ph.removed && ph.meta);
  const missing = fresh.filter((ph) => ph.meta.lat == null).length;
  const warn = $('#edit-gps-warn');
  warn.classList.toggle('hidden', !missing);
  if (missing) {
    warn.textContent = (missing === fresh.length ? t('gps_none', missing) : t('gps_some', missing, fresh.length))
      + ' ' + t('gps_tip');
  }
  grid.querySelectorAll('.ph-star').forEach((b) => b.addEventListener('click', () => {
    draft.coverPhotoId = draftPhotos[Number(b.dataset.i)].id;
    renderDraftPhotos();
  }));
  grid.querySelectorAll('.ph-del').forEach((b) => b.addEventListener('click', () => {
    draftPhotos[Number(b.dataset.i)].removed = true;
    renderDraftPhotos();
  }));
}

function renderDraftCats() {
  const el = $('#edit-cats');
  el.parentElement.classList.toggle('hidden', !activeCats().length);
  el.innerHTML = activeCats().map((c) => {
    const on = draftCats.includes(c.id);
    return `<button type="button" class="cat-chip${on ? ' on' : ''}" data-id="${c.id}"
      style="${catStyle(c)}">${catIcon(c)} ${esc(catLabel(c))}${draftCats[0] === c.id && draftCats.length > 1 ? ' •' : ''}</button>`;
  }).join('');
  el.querySelectorAll('.cat-chip').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    draftCats = draftCats.includes(id) ? draftCats.filter((x) => x !== id) : [...draftCats, id];
    renderDraftCats();
  }));
}

function renderDraftTrip() {
  const names = allTrips(places).map((x) => x.name);
  draftVisits.forEach((v) => { if (v.trip && !names.includes(v.trip)) names.unshift(v.trip); });
  fillTripMenu($('#edit-trip'), $('#edit-trip-new'), names, draftVisit.trip);
}

// Takes what is typed in the fields into the visit they are showing.
function keepVisitFields() {
  draftVisit.date = $('#edit-date').value || null;
  draftVisit.note = $('#edit-visit-note').value.trim();
  draftVisit.trip = chosenTrip($('#edit-trip'), $('#edit-trip-new'), [...places, { visits: draftVisits }]);
}

const isWish = () => $('#seg-status button.active')?.dataset.status === 'wish';

function renderVisitChips() {
  const wish = isWish(); // a place not visited yet has no visits, dates or trips
  const several = draftVisits.length > 1 && !wish;
  $('#edit-date-field').classList.toggle('hidden', wish);
  $('#edit-trip-field').classList.toggle('hidden', wish);
  $('#edit-visits').innerHTML = (several ? sortVisits(draftVisits).map((v) => `
    <button type="button" class="cat-chip${v === draftVisit ? ' on' : ''}" data-id="${esc(v.id)}" style="--c:var(--brand)">${v.date ? esc(fmtDate(v.date)) : t('year_none')}</button>`).join('') : '')
    + (wish ? '' : `<button type="button" class="cat-chip add-visit" style="--c:var(--brand)">${t('visit_add')}</button>`);
  $('#edit-visits').querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => {
    keepVisitFields();
    showDraftVisit(draftVisits.find((v) => v.id === b.dataset.id));
  }));
  $('#edit-visits .add-visit')?.addEventListener('click', () => {
    keepVisitFields();
    const v = newVisit();
    draftVisits.push(v);
    showDraftVisit(v);
  });
  $('#edit-visit-note-field').classList.toggle('hidden', wish || (!several && !draftVisit.note));
  $('#btn-visit-remove').classList.toggle('hidden', !several);
}

function showDraftVisit(v) {
  draftVisit = v;
  $('#edit-date').value = v.date || '';
  $('#edit-visit-note').value = v.note || '';
  renderDraftTrip();
  renderVisitChips();
  renderDraftPhotos();
}

// Adds a visit to the draft. Photos already in the place stay where they are.
function startVisit(day) {
  const owners = draftPhotos.map((ph) => visitOfPhoto(ph, draftVisits));
  const v = newVisit(day);
  draftVisits.push(v);
  draftPhotos.forEach((ph, i) => {
    if (visitOfPhoto(ph, draftVisits) !== owners[i]) { ph.visitId = owners[i].id; ph.pinned = true; }
  });
  return v;
}

// Days between a day and a visit, which covers its date and those of its photos.
const daysFrom = (v, day) => Math.min(...[v.date, ...draftPhotos
  .filter((ph) => !ph.removed && ph.takenAt && visitOfPhoto(ph, draftVisits) === v).map((ph) => ph.takenAt)]
  .filter(Boolean).map((d) => daysApart(d, day)));

// The visit of that day in the draft; a new one if there is none.
function visitOn(day) {
  const [v] = [...draftVisits].sort((a, b) => daysFrom(a, day) - daysFrom(b, day));
  if (daysFrom(v, day) <= GAP_DAYS) return v;
  const empty = draftVisits.length === 1 && !v.date && !v.trip && !v.note && !draftPhotos.length;
  if (!empty) return startVisit(day);
  v.date = day;
  return v;
}

// Gives new photos to visits by the day they were taken: the one being edited
// if it fits, else the closest one, else a new visit is started. A visit covers
// its date and the days of its photos, so a longer stay remains one visit.
function placeNewPhotos(recs) {
  const before = draftVisits.length;
  const untouched = !draft.id && before === 1 && !draftPhotos.some((ph) => !ph.removed);
  // a new place is dated today until its first photos say otherwise
  if ((untouched || autoDated) && draftVisit.date === today() && recs.some((r) => r.meta.takenAt)) draftVisit.date = null;
  const split = !isWish();
  let last = draftVisit;
  [...recs].sort((a, b) => (a.meta.takenAt || '~').localeCompare(b.meta.takenAt || '~')).forEach((rec) => {
    const day = rec.meta.takenAt?.slice(0, 10);
    let v = draftVisit;
    if (day && !v.date && !(split && Number.isFinite(daysFrom(v, day)) && daysFrom(v, day) > GAP_DAYS)) v.date = day;
    if (day && split && daysFrom(v, day) > GAP_DAYS) {
      [v] = [...draftVisits].sort((a, b) => daysFrom(a, day) - daysFrom(b, day));
      if (daysFrom(v, day) > GAP_DAYS) v = startVisit(day);
    }
    last = v;
    draftPhotos.push({ ...stagedEntry(rec), visitId: v.id });
  });
  if (draftVisits.length === 1) draftPhotos.forEach((ph) => { if (ph.isNew) ph.visitId = null; });
  const added = draftVisits.length - before;
  if (added) banner(t('visits_added', added), 6000);
  return last;
}

// The name field; once cleared, no suggestion from the map is put back in.
let nameCleared = false;
function setName(name) {
  $('#edit-name').value = name;
  $('#btn-name-clear').classList.toggle('hidden', !name);
}

function setStatusSeg(status) {
  document.querySelectorAll('#seg-status button').forEach((b) => {
    b.classList.toggle('active', b.dataset.status === status);
  });
}

function stagedEntry(rec) {
  return { id: rec.meta.id, thumb: rec.meta.thumb, takenAt: rec.meta.takenAt, file: rec.file, meta: rec.meta, isNew: true, removed: false };
}

// staged: photos to add; day: a day to add a visit for when there are none.
function openEditor(place, photos = [], staged = [], day = null) {
  if (moving) return;
  draft = { ...place };
  autoDated = false;
  draftPhotos = [
    ...photos.map((ph) => ({ id: ph.id, visitId: ph.visitId, thumb: ph.thumb, takenAt: ph.takenAt, isNew: false, removed: false })),
  ];
  $('#edit-title').textContent = place.id ? t('edit_place') : t('new_place');
  nameCleared = false;
  setName(draft.name || '');
  $('#edit-notes').value = draft.notes || '';
  $('#edit-where').textContent = regionLine(draft) || `${draft.lat.toFixed(5)}, ${draft.lon.toFixed(5)}`;
  setStatusSeg(draft.status || 'visited');
  draftCats = (draft.categories || []).filter((id) => category(id));
  renderDraftCats();
  draftVisits = (draft.status === 'wish' && storedVisits(draft).length < 2 ? [{ ...storedVisits(draft)[0], date: null, trip: null }] : storedVisits(draft)).map((v) => ({ ...v }));
  draftVisit = sortVisits(draftVisits).filter((v) => v.date).pop() || draftVisits[0]; // the latest
  showDraftVisit(staged.length ? placeNewPhotos(staged) : (day ? visitOn(day) : draftVisit));
  $('#btn-edit-delete').classList.toggle('hidden', !place.id);
  openSheet('#sheet-edit');
}

// Photos in the draft that were not saved: the app's copies aren't needed any
// more. After a cancel, photos from the share menu keep waiting.
function dropUnsaved(cancelled = false) {
  draftPhotos.filter((ph) => ph.isNew && !isWaiting(ph.file))
    .forEach((ph) => (cancelled ? ph.file.release?.() : ph.file.discard?.()));
}

// Shared by both "add photos" buttons.
const picking = {
  onProgress: (n, total) => banner(total ? t('picking_photos', n, total) : null),
  onFailed: (n) => banner(t('pick_failed', n), 6000),
};

async function addFilesToDraft(files) {
  if (!files.length) return [];
  banner(t('processing_photos', files.length));
  const recs = [];
  for (const f of files) recs.push(await importPhoto(f));
  const noPreview = recs.filter((r) => !r.meta.thumb).length;
  banner(noPreview ? t('no_preview', noPreview) : null, noPreview ? 5000 : 0);
  return recs;
}

// Categories that are switched off stay with the place, unseen and in their
// position: the first one is the main one.
function withUnseen(chosen, stored) {
  const rest = [...chosen];
  return [...stored.map((id) => (category(id) ? rest.shift() : id)).filter(Boolean), ...rest];
}

async function saveDraft() {
  if (saving) return;
  saving = true;
  $('#btn-edit-save').disabled = true;
  try {
    const status = $('#seg-status button.active')?.dataset.status || 'visited';
    keepVisitFields();
    // a visit that was added but left empty is not kept
    const used = draftVisits.filter((v) => v === draftVisits[0] || v.date || v.trip || v.note
      || draftPhotos.some((ph) => !ph.removed && ph.visitId === v.id));
    // "want to visit" has no date or trip; several past visits are only hidden
    if (status === 'wish' && used.length === 1) Object.assign(used[0], { date: null, trip: null });
    const saved = await store.savePlace({
      ...draft,
      name: $('#edit-name').value.trim(),
      ...visitFields(used),
      notes: $('#edit-notes').value.trim(),
      status,
      categories: withUnseen(draftCats, draft.categories || []),
      coverPhotoId: coverId(),
    });
    // from here on a retried save updates this place instead of creating another
    draft = saved;
    for (const ph of draftPhotos) {
      if (ph.isNew && !ph.removed) {
        // one original in memory at a time
        await store.addPhoto({ ...ph.meta, placeId: saved.id, visitId: ph.visitId || null }, await originalSource(ph.file));
        ph.isNew = false;
      } else if (!ph.isNew && ph.removed && !ph.deleted) {
        await store.deletePhoto(ph.id);
        ph.deleted = true;
      } else if (ph.pinned && !ph.removed) {
        await store.setPhotoVisit(ph.id, ph.visitId);
        ph.pinned = false;
      }
    }
    dropUnsaved();
    closeSheet('#sheet-edit');
    if (!tripOnMap) reveal(saved); // else the saved place would vanish
    await refresh();
    if (draftWaits()) endPlacing(); else await showPlace(saved.id);
    if (!saved.region && !saved.regionChecked) backfillRegions(); // e.g. saved before the address lookup came back
  } catch (e) {
    console.error(e);
    const full = e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
    banner(full ? t('storage_full') : t('save_failed', e.message || e), 8000);
  } finally {
    saving = false;
    $('#btn-edit-save').disabled = false;
  }
}

async function deleteDraft() {
  if (!draft?.id) return;
  if (!window.confirm(t('confirm_delete', draft.name || t('unnamed')))) return;
  try {
    await store.deletePlace(draft.id);
    dropUnsaved(true);
    closeSheet('#sheet-edit');
    await refresh();
    if (draftWaits()) endPlacing();
  } catch (e) {
    console.error(e);
    banner(t('save_failed', e.message || e), 6000);
  }
}

function initEditor() {
  document.querySelectorAll('#seg-status button').forEach((b) => {
    b.addEventListener('click', () => {
      const wasWish = isWish();
      setStatusSeg(b.dataset.status);
      if (wasWish && !isWish() && !$('#edit-date').value && draftVisits.length === 1) {
        $('#edit-date').value = today();
        autoDated = true;
      }
      keepVisitFields();
      renderVisitChips();
      renderDraftPhotos();
    });
  });
  initPhotoInput($('#edit-photo-input'), { ...picking, onPicked: async (files) => {
    const recs = await addFilesToDraft(files);
    if (!recs.length) return;
    keepVisitFields();
    showDraftVisit(placeNewPhotos(recs));
  } });
  initTripMenu($('#edit-trip'), $('#edit-trip-new'));
  $('#edit-date').addEventListener('change', () => {
    autoDated = false;
    keepVisitFields();
    renderVisitChips();
    renderDraftPhotos();
  });
  $('#btn-visit-remove').addEventListener('click', () => {
    if (!window.confirm(t('visit_confirm_remove'))) return;
    draftVisits = draftVisits.filter((v) => v !== draftVisit);
    showDraftVisit(sortVisits(draftVisits)[0]);
  });
  $('#edit-name').addEventListener('input', (e) => $('#btn-name-clear').classList.toggle('hidden', !e.target.value));
  $('#btn-name-clear').addEventListener('click', () => {
    nameCleared = true;
    setName('');
    $('#edit-name').focus();
  });
  $('#btn-edit-save').addEventListener('click', saveDraft);
  $('#btn-edit-delete').addEventListener('click', deleteDraft);
  $('#btn-edit-cancel').addEventListener('click', () => {
    if (saving) return;
    dropUnsaved(true);
    closeSheet('#sheet-edit');
    if (draftWaits()) endPlacing();
  });
}

/* ---------------- adding places ---------------- */

// Asks whether it is one of the places close by: resolves to that place, 'new'
// or null (cancelled).
let nearDone = null;
let nearUrls = [];
function askNear(near) {
  answerNear(null);
  $('#near-list').innerHTML = near.map(({ p, d }) => placeRow(p, nearUrls, `<span class="li-count">${fmtDistance(d)}</span>`)).join('');
  $('#near-list').querySelectorAll('li').forEach((li, i) => li.addEventListener('click', () => answerNear(near[i].p)));
  openSheet('#sheet-near');
  return new Promise((resolve) => { nearDone = resolve; });
}
function answerNear(answer) {
  closeSheet('#sheet-near');
  nearUrls.forEach((u) => URL.revokeObjectURL(u));
  nearUrls = [];
  nearDone?.(answer);
  nearDone = null;
}

// Everything that adds a place goes through here.
async function newPlaceAt(lat, lon, extra = {}, staged = []) {
  if (moving) return;
  if (waiting && !staged.length) {
    endPickMode();
    clearSearch();
    staged = waiting.recs;
    extra = { ...extra, status: 'visited', ...visitFields([{ ...newVisit(waiting.date), trip: waiting.trip || null }]) };
  }
  const near = places.map((p) => ({ p, d: metres(p, { lat, lon }) })).filter((x) => x.d < NEAR_M)
    .sort((a, b) => a.d - b.d).slice(0, 5);
  const answer = near.length ? await askNear(near) : 'new';
  if (!answer) { dropStaged(staged); return; }
  if (answer !== 'new') {
    const cur = await store.getPlace(answer.id);
    // "want to visit" has nothing to add to a place that is already there
    if (cur && extra.status === 'wish') showPlace(cur.id);
    else if (cur) openEditor({ ...cur, status: 'visited' }, await store.photosFor(cur.id), staged, extra.date || today());
    else dropStaged(staged);
    return;
  }
  const place = { lat, lon, status: 'visited', date: today(), name: '', notes: '', ...extra };
  openEditor(place, [], staged);
  // fill in the name and region in the background
  const geo = await reverseGeocode(lat, lon);
  if (draft && draft.lat === lat && draft.lon === lon && !draft.id) {
    // without a Mapy.com key the search result has already said where it is
    if (geo.region || geo.country) Object.assign(draft, {
      municipality: geo.municipality || null,
      region: geo.region || null,
      district: geo.district || null,
      regions: geo.regions || [],
      country: geo.country || null,
      countryCode: geo.countryCode || null,
    });
    if (!nameCleared && !$('#edit-name').value && (extra.name || geo.name)) setName(extra.name || geo.name);
    $('#edit-where').textContent = regionLine(draft) || $('#edit-where').textContent;
  }
}

/* ---------------- moving a place ---------------- */

// The editor is hidden (not closed, so unsaved changes and photos stay),
// the map is centred on the place and the crosshair marks the new spot.
// The move is kept when the editor is saved.
let moving = false;
let moveOrigin = null;
let moveView = null;
let moveSeq = 0;

function startMove() {
  if (!draft || moving || saving) return;
  moving = true;
  document.activeElement?.blur?.(); // iOS keeps the keyboard up otherwise
  clearSearch();
  moveView = { center: map.getCenter(), zoom: map.getZoom() };
  map.closePopup();
  $('#sheet-edit').classList.add('hidden');
  moveOrigin = L.marker([draft.lat, draft.lon], {
    icon: L.divIcon({ className: 'move-origin', iconSize: [18, 18], iconAnchor: [9, 9] }),
    interactive: false,
    keyboard: false,
  }).addTo(map);
  if (draft.id) markers.get(draft.id)?.setOpacity(0.4);
  map.setView([draft.lat, draft.lon], Math.max(map.getZoom(), 15), { animate: false });
  document.body.classList.add('moving');
}

function endMove() {
  moving = false;
  document.body.classList.remove('moving');
  moveOrigin?.remove();
  moveOrigin = null;
  if (draft?.id) markers.get(draft.id)?.setOpacity(1);
  $('#sheet-edit').classList.remove('hidden');
}

function cancelMove() {
  if (moveView) map.setView(moveView.center, moveView.zoom, { animate: false });
  endMove();
}

async function confirmMove() {
  const c = map.getCenter().wrap();
  endMove();
  const lat = Math.round(c.lat * 1e6) / 1e6;
  const lon = Math.round(c.lng * 1e6) / 1e6;
  const target = draft;
  // the old municipality/region no longer apply; the background check fills them in later if we're offline
  Object.assign(target, {
    lat, lon,
    municipality: null, region: null, district: null, regions: [],
    country: null, countryCode: null, regionChecked: false, krajChecked: false,
  });
  $('#edit-where').textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  const seq = ++moveSeq;
  const geo = await reverseGeocode(lat, lon);
  if (seq !== moveSeq || draft !== target || target.lat !== lat || target.lon !== lon) return;
  if (!geo.region && !geo.country) return;
  Object.assign(target, {
    municipality: geo.municipality || null,
    region: geo.region || null,
    district: geo.district || null,
    regions: geo.regions || [],
    country: geo.country || null,
    countryCode: geo.countryCode || null,
    regionChecked: true,
    krajChecked: true,
  });
  if (!nameCleared && !$('#edit-name').value && geo.name) setName(geo.name);
  $('#edit-where').textContent = regionLine(target) || $('#edit-where').textContent;
}

// Photos without a position, waiting for the user to set the cross on the map.
// They belong to whoever asked (unplaced.js), so a cancel doesn't discard them.
let waiting = null; // { recs, date, trip, done }
const isWaiting = (file) => !!waiting?.recs.some((r) => r.file === file);
const draftWaits = () => draftPhotos.some((ph) => isWaiting(ph.file));

function dropStaged(staged) {
  if (staged.some((r) => isWaiting(r.file))) endPlacing(); else staged.forEach((r) => r.file.release?.());
}

// Makes a new place for these photos: the cross on the map, then the editor.
// near: a place to start the map at; trip: for the new place. done() is called when it is over, saved or not.
export function placePhotos(recs, { near, trip }, done) {
  const date = recs.map((r) => r.meta.takenAt).filter(Boolean).sort()[0]?.slice(0, 10) || null;
  waiting = { recs, date, trip, done };
  map.closePopup();
  if (near) map.setView([near.lat, near.lon], Math.max(map.getZoom(), 13), { animate: false });
  document.body.classList.add('placing');
  startPickMode();
}
function endPlacing() {
  const { done } = waiting;
  waiting = null;
  endPickMode();
  document.body.classList.remove('placing');
  done();
}

function startPickMode() {
  $('#pick-bar p').textContent = waiting ? t('un_pick_hint', waiting.recs.length) : t('pick_hint');
  document.body.classList.add('picking');
}
function endPickMode() {
  document.body.classList.remove('picking');
}

// Opens the editor of an existing place with these photos added.
export async function addPhotosToPlace(id, files) {
  const place = await store.getPlace(id);
  if (!place) { files.forEach((f) => f.release?.()); return; }
  const [photos, recs] = [await store.photosFor(id), await addFilesToDraft(files)];
  openEditor(place, photos, recs);
}

export async function addFromPhotos(files) {
  endPickMode();
  const recs = await addFilesToDraft(files);
  if (!recs.length) return;
  const withGps = recs.find((r) => r.meta.lat != null);
  const c = withGps ? { lat: withGps.meta.lat, lng: withGps.meta.lon } : map.getCenter();
  const date = recs.map((r) => r.meta.takenAt).filter(Boolean).sort()[0];
  if (withGps) map.setView([c.lat, c.lng], Math.max(map.getZoom(), 13));
  await newPlaceAt(c.lat, c.lng, { date: date ? date.slice(0, 10) : today() }, recs);
}

// Long-press on the map (touch), or right-click on desktop.
function initLongPress() {
  const el = map.getContainer();
  let timer = null;
  let start = null;
  let armed = null; // latlng ready to add once the finger lifts
  const cancel = () => { clearTimeout(timer); timer = null; armed = null; };
  el.addEventListener('touchstart', (e) => {
    cancel();
    if (moving || e.touches.length !== 1
      || e.target.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup')) return;
    const tch = e.touches[0];
    start = { x: tch.clientX, y: tch.clientY };
    timer = setTimeout(() => {
      timer = null;
      const rect = el.getBoundingClientRect();
      armed = map.containerPointToLatLng([start.x - rect.left, start.y - rect.top]);
      navigator.vibrate?.(20);
    }, 600);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if ((!timer && !armed) || !start) return;
    const tch = e.touches[0];
    if (Math.hypot(tch.clientX - start.x, tch.clientY - start.y) > 10) cancel();
  }, { passive: true });
  // open the editor on release, so lifting the finger can't tap a button in it
  el.addEventListener('touchend', (e) => {
    const ll = armed;
    cancel();
    if (ll) {
      e.preventDefault();
      newPlaceAt(ll.lat, ll.lng);
    }
  });
  el.addEventListener('touchcancel', cancel, { passive: true });
  map.on('contextmenu', (e) => {
    if (moving) return;
    if (e.originalEvent?.pointerType === 'touch' || 'ontouchstart' in window) return;
    newPlaceAt(e.latlng.lat, e.latlng.lng);
  });
}

/* ---------------- list ---------------- */

let listUrls = [];
let region = ''; // '' = everywhere, a kraj key, 'abroad' or 'unknown'

// Rows are places or trips: { years: [...], regions: [...] }
const inRegion = (r) => !region || r.regions.includes(region);

function countBy(rows, field) {
  const counts = new Map();
  rows.forEach((r) => new Set(r[field]).forEach((k) => counts.set(k, (counts.get(k) || 0) + 1)));
  return counts;
}

function fillMenu(sel, all, rows, counts, value) {
  sel.replaceChildren(new Option(all, ''),
    ...rows.map((r) => new Option(`${r.label} (${counts.get(r.key) || 0})`, r.key)));
  sel.value = value;
  sel.classList.toggle('on', !!value);
}

const yearLabel = (y) => (y === 'none' ? t('year_none') : y);

// The years to choose from, the latest first; the chosen one is always there.
function yearRows(counts) {
  const years = [...new Set([...counts.keys(), year])].filter((y) => y && y !== 'none').sort().reverse();
  if (counts.has('none') || year === 'none') years.push('none');
  return years.map((y) => ({ key: y, label: yearLabel(y) }));
}

function renderYearMenu(list) {
  const counts = countBy(list, 'years');
  const rows = yearRows(counts);
  fillMenu($('#list-year'), t('year_all'), rows, counts, year);
}

// Fills the region menu with the regions these places are in.
function renderRegionMenu(list) {
  const counts = countBy(list, 'regions');
  const lang = getLang();
  const kraje = CZ_REGIONS.map((r) => ({ key: r.key, label: lang === 'cs' ? r.cs : r.en }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));
  const rows = [...kraje, { key: 'abroad', label: t('region_abroad') }, { key: 'unknown', label: t('region_unknown') }]
    .filter((r) => counts.has(r.key) || r.key === region);
  fillMenu($('#list-region'), t('region_all'), rows, counts, region);
}

// One place as a list row (list, trip and trip editor).
function placeRow(p, urls, end = '', dates = visitDates(p), key = p.id) {
  const th = summary.get(p.id)?.thumb;
  return `<li data-id="${esc(p.id)}" data-key="${esc(key)}">
      <div class="li-thumb li-${p.status}">${th ? `<img src="${tracked(urls, th)}" alt="">` : (p.status === 'wish' ? '★' : '●')}</div>
      <div class="li-text">
        <b>${esc(p.name) || t('unnamed')}</b>
        <span>${esc([dates, regionLine(p)].filter(Boolean).join(' · '))}</span>
      </div>
      ${end}
    </li>`;
}
function photoCount(p) {
  const n = summary.get(p.id)?.count || 0;
  return n ? `<span class="li-count">📷 ${n}</span>` : '';
}

function renderTripList(trips) {
  const ul = $('#list-ul');
  ul.innerHTML = trips.map((x, i) => {
    const th = x.stops.map((s) => summary.get(s.place.id)?.thumb).find(Boolean);
    return `<li data-i="${i}">
      <div class="li-thumb li-visited">${th ? `<img src="${tracked(listUrls, th)}" alt="">` : '🧭'}</div>
      <div class="li-text"><b>${esc(x.name)}</b><span>${esc(fmtRange(x.from, x.to))}</span></div>
      <span class="li-count">📍 ${x.stops.length}</span>
    </li>`;
  }).join('') || `<li class="empty">${t(allTrips(places).length ? 'trips_no_match' : 'trips_empty')}</li>`;
  ul.querySelectorAll('li[data-i]').forEach((li) => li.addEventListener('click', () => showTrip(trips[li.dataset.i].name)));
}

function renderList() {
  listUrls.forEach((u) => URL.revokeObjectURL(u));
  listUrls = [];
  const tripsTab = filter === 'trips';
  // trips always show all their places; the other tabs choose the status themselves
  const off = !tripsTab && [...hiddenCats].some((id) => filter === 'all' || !STATUSES.includes(id.slice(1)));
  $('#list-filter-note').classList.toggle('hidden', !off);
  $('#list-filters').classList.toggle('hidden', !places.length);
  $('#btn-trip-new').classList.toggle('hidden', !tripsTab || !places.length);
  const rows = tripsTab
    ? allTrips(places).map((trip) => ({
      trip,
      years: trip.stops.map((x) => (x.visit.date || '').slice(0, 4) || 'none'),
      regions: trip.stops.map((x) => regionGroup(x.place)),
    }))
    : places.filter((p) => (filter === 'all' ? passes(p) : p.status === filter && inCat(p)))
      .map((p) => ({ p, years: yearsOf(p), regions: [regionGroup(p)] }));
  // each menu counts what the other one lets through
  renderRegionMenu(rows.filter(inYear));
  renderYearMenu(rows.filter(inRegion));
  const fits = rows.filter((r) => inRegion(r) && inYear(r));
  document.querySelectorAll('#seg-filter button').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === filter);
  });
  renderStats($('#stats'), places, summary, getLang());
  if (tripsTab) { renderTripList(fits.map((r) => r.trip)); return; }
  const items = fits.map((r) => r.p)
    .sort((a, b) => (b.date || b.createdAt).localeCompare(a.date || a.createdAt));
  const ul = $('#list-ul');
  if (!items.length) {
    ul.innerHTML = `<li class="empty">${t(places.length ? 'list_no_match' : 'list_empty')}</li>`;
    return;
  }
  ul.innerHTML = items.map((p) => placeRow(p, listUrls, photoCount(p))).join('');
  ul.querySelectorAll('li[data-id]').forEach((li) => li.addEventListener('click', () => {
    toggleList(false);
    showPlace(li.dataset.id);
  }));
}

/* ---------------- trips ---------------- */

let tripUrls = [];

function showTrip(name) {
  const trip = allTrips(places).find((x) => x.name === name);
  if (!trip || moving) return;
  tripUrls.forEach((u) => URL.revokeObjectURL(u));
  tripUrls = [];
  $('#trip-name').textContent = trip.name;
  $('#trip-info').textContent = [fmtRange(trip.from, trip.to), t('trip_places', trip.stops.length)].filter(Boolean).join(' · ');
  const ul = $('#trip-list');
  ul.innerHTML = trip.stops.map((s) => placeRow(s.place, tripUrls, '', s.visit.date ? fmtDate(s.visit.date) : '')).join('');
  ul.querySelectorAll('li').forEach((li) => li.addEventListener('click', () => {
    toggleList(false);
    showPlace(li.dataset.id);
  }));
  $('#btn-trip-edit').onclick = () => editTrip(trip.name);
  $('#btn-trip-map').onclick = () => showTripOnMap(trip);
  openSheet('#sheet-trip');
}

async function showTripOnMap(trip) {
  closeSheet('#sheet-trip');
  toggleList(false);
  tripOnMap = trip.name;
  await refresh();
  fitMap(trip.stops.map((s) => [s.place.lat, s.place.lon]));
}

function fitMap(points) {
  map.fitBounds(points, { paddingTopLeft: [40, 170], paddingBottomRight: [70, 60], maxZoom: 14 });
}

// Trip editor: its name and a tick for each visit.
let tripOld = null;         // name before the edit, null for a new trip
let tripKeys = new Set();     // visits ticked, see allVisits()
let tripSaving = false;

function editTrip(name) {
  tripOld = name;
  tripKeys = new Set(allVisits(places).filter((s) => name && s.visit.trip === name).map((s) => s.key));
  $('#trip-edit-title').textContent = t(name ? 'trip_edit' : 'trip_new');
  $('#trip-edit-name').value = name || '';
  $('#trip-edit-find').value = '';
  $('#btn-trip-ungroup').classList.toggle('hidden', !name);
  renderTripPicker();
  openSheet('#sheet-trip-edit');
}

function renderTripPicker() {
  tripUrls.forEach((u) => URL.revokeObjectURL(u));
  tripUrls = [];
  const q = $('#trip-edit-find').value.trim().toLowerCase();
  const date = (s) => (s.visit.date ? fmtDate(s.visit.date) : '');
  const when = (s) => s.visit.date || s.place.createdAt || '';
  const mine = (s) => (tripOld && s.visit.trip === tripOld ? 1 : 0); // its places first
  const list = allVisits(places)
    .filter((s) => !q || `${s.place.name} ${regionLine(s.place)} ${date(s)}`.toLowerCase().includes(q))
    .sort((a, b) => mine(b) - mine(a) || when(b).localeCompare(when(a)));
  const ul = $('#trip-edit-list');
  const other = ({ trip }) => (trip && trip !== tripOld ? `<span class="li-count li-trip">🧭 ${esc(trip)}</span>` : '');
  ul.innerHTML = list.map((s) => placeRow(s.place, tripUrls, `${other(s.visit)}<span class="tick"></span>`, date(s), s.key)).join('')
    || `<li class="empty">${t('list_no_match')}</li>`;
  const count = () => { $('#trip-edit-count').textContent = t('trip_places', tripKeys.size); };
  count();
  ul.querySelectorAll('li[data-id]').forEach((li) => {
    const { key } = li.dataset;
    const mark = () => {
      li.classList.toggle('on', tripKeys.has(key));
      li.setAttribute('aria-checked', tripKeys.has(key));
    };
    li.setAttribute('role', 'checkbox');
    mark();
    li.addEventListener('click', () => {
      if (!tripKeys.delete(key)) tripKeys.add(key);
      mark();
      count();
    });
  });
}

async function storeTrip(name, keys) {
  if (tripSaving) return false;
  tripSaving = true;
  try {
    await saveTrip(places, tripOld, name, keys);
    if (tripOnMap && tripOnMap === tripOld) tripOnMap = name;
    return true;
  } catch (e) {
    console.error(e);
    banner(t('save_failed', e.message || e), 6000);
    return false;
  } finally {
    tripSaving = false;
    await refresh();
  }
}

async function saveTripEdit() {
  let name = cleanTrip($('#trip-edit-name').value);
  if (!name) { banner(t('trip_need_name'), 4000); $('#trip-edit-name').focus(); return; }
  if (!tripKeys.size) { banner(t('trip_need_places'), 4000); return; }
  const same = matchTrip(places, name);
  // another trip already has this name: its places stay in, both become one
  if (places.some((p) => inTrip(p, same)) && same !== tripOld) {
    if (!window.confirm(t('trip_merge', same))) return;
    name = same;
  }
  if (await storeTrip(name, tripKeys)) showTrip(name);
}

async function ungroupTrip() {
  if (!window.confirm(t('trip_confirm_ungroup', tripOld))) return;
  if (await storeTrip(null, new Set())) closeSheet('#sheet-trip-edit');
}

function initTrips() {
  $('#btn-trip-new').addEventListener('click', () => editTrip(null));
  $('#trip-edit-find').addEventListener('input', renderTripPicker);
  $('#btn-trip-save').addEventListener('click', saveTripEdit);
  $('#btn-trip-ungroup').addEventListener('click', ungroupTrip);
  $('#trip-bar-name').addEventListener('click', () => {
    if (tripOnMap) showTrip(tripOnMap);
    else if (markers.size) fitMap([...markers.values()].map((m) => m.getLatLng()));
  });
  $('#trip-bar-close').addEventListener('click', () => {
    if (tripOnMap) tripOnMap = null; else year = '';
    refresh();
  });
}

// Filter sheet: a year, and switches for categories (map and list).
// Changes only the part of the filter that hides the place.
function reveal(p) {
  if (!inYear({ years: yearsOf(p) })) year = '';
  if (!passes(p)) unhide(p);
}

function unhide(p) {
  hiddenCats.delete(`_${p.status}`);
  const ids = (p.categories || []).filter((id) => category(id));
  (ids.length ? ids : [NONE]).forEach((id) => hiddenCats.delete(id));
  saveHidden();
}

function renderFilter() {
  // years count what the switches let through, the switches what the year does
  const years = countBy(places.filter(passes).map((p) => ({ years: yearsOf(p) })), 'years');
  $('#filter-years').innerHTML = [{ key: '', label: t('year_all') }, ...yearRows(years)].map((r) => `
    <button type="button" class="cat-chip${r.key === year ? ' on' : ''}" data-year="${esc(r.key)}" aria-pressed="${r.key === year}"
      style="--c:var(--brand)">${esc(r.label)}${r.key ? ` <small>${years.get(r.key) || 0}</small>` : ''}</button>`).join('');
  $('#filter-years').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    year = b.dataset.year;
    tripOnMap = null; // a trip on the map would hide the choice
    refresh();
  }));
  const counts = new Map();
  places.forEach((p) => {
    if (!inYear({ years: yearsOf(p) })) return;
    counts.set(`_${p.status}`, (counts.get(`_${p.status}`) || 0) + 1);
    if (hiddenCats.has(`_${p.status}`)) return; // categories count what can be shown
    const ids = (p.categories || []).filter((id) => category(id));
    (ids.length ? ids : [NONE]).forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
  });
  const rows = [...activeCats().map((c) => ({ ...c, label: catLabel(c) })),
    { ...NO_CATEGORY, id: NONE, label: t('no_category') }];
  const statusRows = [{ id: '_visited', icon: '●', color: '#1e6fd9', label: t('status_visited') },
    { id: '_wish', icon: '★', color: '#2e9e4f', label: t('status_wish') }];
  const el = $('#filter-list');
  const row = (r) => `
    <button type="button" class="filter-row${hiddenCats.has(r.id) ? '' : ' on'}" data-id="${r.id}" style="${catStyle(r)}">
      <i class="f-dot"></i><span class="f-label">${catIcon(r)} ${esc(r.label)}</span>
      <small>${counts.get(r.id) || 0}</small><span class="switch"></span>
    </button>`;
  el.innerHTML = `${statusRows.map(row).join('')}<h3>${t('categories')}</h3>${rows.map(row).join('')}`;
  el.querySelectorAll('.filter-row').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    if (hiddenCats.has(id)) hiddenCats.delete(id); else hiddenCats.add(id);
    saveHidden();
    refresh();
  }));
}

function openFilter() {
  renderFilter();
  openSheet('#sheet-filter');
}

function toggleList(show) {
  $('#list-panel').classList.toggle('hidden', !show);
  $('#btn-list').classList.toggle('active', show);
  document.body.classList.toggle('listing', show);
  if (show) renderList();
}

/* ---------------- search ---------------- */

let searchTimer = null;
let searchSeq = 0;

const OSM_WAIT_MS = 700; // on top of the pause in typing, see searchOsm()

let searched = ''; // the text the list on screen is for

async function runSearch(q) {
  const seq = ++searchSeq;
  searched = q;
  const ql = q.toLowerCase();
  const found = {
    mine: places.filter((p) => (p.name || '').toLowerCase().includes(ql)).slice(0, 5),
    mapy: [],
    osm: [],
    osmState: '', // '', 'searching', 'failed', 'nothing', 'done', or 'off' for coordinates
  };
  const at = parseCoords(q); // needs no key and no signal
  if (at) {
    found.osmState = 'off';
    found.mapy = [{ ...at, name: `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`, sub: t('coordinates'), coords: true }];
  } else {
    try { found.mapy = await searchPlaces(q, nearMap()); } catch { /* no key or no signal */ }
  }
  if (seq !== searchSeq) return; // a newer search is running
  // Mapy.com answers with something similar when it doesn't know the place:
  // unless every word was found, ask OpenStreetMap as well
  const words = plain(q).split(/[\s,]+/).filter(Boolean);
  const known = found.mapy.some((r) => words.every((w) => plain(`${r.name} ${r.sub}`).includes(w)));
  const more = async () => {
    found.osmState = 'searching';
    renderSearch(found, more);
    try {
      const list = await searchOsm(q, nearMap());
      found.osm = list.filter((r) => !found.mapy.some((m) => sameSpot(m, r)));
      found.osmState = found.osm.length ? 'done' : 'nothing';
    } catch (e) {
      console.warn('OpenStreetMap search', e);
      found.osmState = 'failed';
      if (seq === searchSeq) searched = ''; // Enter tries again
    }
    if (seq === searchSeq) renderSearch(found, more);
  };
  if (at || known) { renderSearch(found, more); return; }
  found.osmState = 'searching';
  renderSearch(found, more);
  await new Promise((resolve) => { setTimeout(resolve, OSM_WAIT_MS); });
  if (seq === searchSeq) more();
}

// Results closer to the middle of the map come first, unless it shows half of Europe.
const nearMap = () => (map.getZoom() >= 9 ? map.getCenter().wrap() : null);

function renderSearch({ mine, mapy, osm, osmState }, more) {
  const ul = $('#search-results');
  const rows = [
    ...mine.map((p) => ({ icon: p.status === 'wish' ? '★' : '●', name: p.name, sub: t('my_place'), open: () => showPlace(p.id) })),
    ...mapy.map((r) => ({ icon: '⌕', name: r.name, sub: r.sub, open: () => showSearchResult(r) })),
    ...osm.map((r) => ({ icon: '⌕', name: r.name, sub: r.sub, open: () => showSearchResult(r) })),
  ];
  const html = rows.map((r, i) => `<li data-i="${i}"><span class="sr-icon">${r.icon}</span>
      <span><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></span></li>`);
  if (mapy.length && !mapy[0].coords) {
    html.splice(mine.length + mapy.length, 0, '<li class="mapy-credit"><img src="https://api.mapy.com/img/api/logo.svg" alt="Mapy.com"></li>');
  }
  if (osmState === 'done') html.push('<li class="osm-credit">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></li>');
  else if (osmState === '') html.push(`<li class="osm-more"><span class="sr-icon">⌕</span><span>${t('osm_more')}</span></li>`);
  else if (osmState === 'nothing') html.push(`<li class="muted">${t(rows.length ? 'osm_nothing' : 'no_results')}</li>`);
  else if (osmState !== 'off') html.push(`<li class="muted${osmState === 'failed' ? ' osm-more' : ''}">${t(`osm_${osmState}`)}</li>`);
  ul.innerHTML = html.join('');
  ul.classList.remove('hidden');
  ul.querySelector('.osm-more')?.addEventListener('click', more);
  ul.querySelectorAll('li[data-i]').forEach((li) => li.addEventListener('click', () => {
    clearSearch();
    rows[Number(li.dataset.i)].open();
  }));
}

let resultMarker = null;

function showSearchResult(r) {
  map.setView([r.lat, r.lon], Math.max(map.getZoom(), 14));
  if (resultMarker) resultMarker.remove();
  const html = `<div class="popup"><b>${esc(r.name)}</b><small>${esc(r.sub)}</small>
    <div class="popup-actions">
      <button data-status="visited">${t('add_visited')}</button>
      <button data-status="wish">${t('add_wish')}</button>
    </div></div>`;
  resultMarker = L.marker([r.lat, r.lon], {
    icon: L.divIcon({ className: 'pin pin-search', html: '<div class="pin-body"><span>⌕</span></div>', iconSize: [36, 44], iconAnchor: [18, 42] }),
  }).addTo(map).bindPopup(html, { offset: [0, -38], closeButton: false }).openPopup();
  resultMarker.getPopup().getElement()?.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      resultMarker.remove();
      resultMarker = null;
      newPlaceAt(r.lat, r.lon, {
        name: r.coords ? '' : r.name, // the map fills in a name
        status: b.dataset.status,
        date: b.dataset.status === 'wish' ? null : today(),
        municipality: r.municipality || null,
        region: r.region || null,
        district: r.district || null,
        country: r.country || null,
        countryCode: r.countryCode || null,
      });
    });
  });
  resultMarker.on('popupclose', () => { resultMarker?.remove(); resultMarker = null; });
}

function clearSearch() {
  searchSeq++; // an answer still on its way must not reopen the list
  searched = '';
  clearTimeout(searchTimer);
  $('#search-input').value = '';
  $('#search-input').blur();
  $('#search-results').classList.add('hidden');
  $('#search-clear').classList.add('hidden');
}

function initSearch() {
  const input = $('#search-input');
  input.addEventListener('input', () => {
    const q = input.value.trim();
    $('#search-clear').classList.toggle('hidden', !input.value);
    clearTimeout(searchTimer);
    if (q.length < 2) { searchSeq++; searched = ''; $('#search-results').classList.add('hidden'); return; }
    searchTimer = setTimeout(() => runSearch(q), 350);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (q && q !== searched) runSearch(q);
  });
  $('#search-clear').addEventListener('click', clearSearch);
}

/* ---------------- init ---------------- */

export async function initDiary(theMap, theBanner) {
  map = theMap;
  map.on('zoomend', pinsOrDots);
  pinsOrDots();
  banner = theBanner;
  initViewer();
  initEditor();
  initLongPress();
  initSearch();
  initTrips();
  $('#merge-find').addEventListener('input', renderMerge);
  $('#btn-near-new').addEventListener('click', () => answerNear('new'));
  $('#btn-near-cancel').addEventListener('click', () => answerNear(null));
  $('#btn-merge-cancel').addEventListener('click', () => { closeSheet('#sheet-merge'); showPlace(mergeInto.id); });

  $('#btn-add').addEventListener('click', startPickMode);
  $('#btn-filter').addEventListener('click', openFilter);
  $('#btn-filter-all').addEventListener('click', () => { hiddenCats.clear(); year = ''; saveHidden(); refresh(); });
  $('#btn-filter-none').addEventListener('click', () => {
    activeCats().forEach((c) => hiddenCats.add(c.id));
    hiddenCats.add(NONE);
    saveHidden();
    refresh();
  });
  $('#list-filter-note button').addEventListener('click', () => { toggleList(false); openFilter(); });
  $('#btn-edit-move').addEventListener('click', startMove);
  $('#btn-move-cancel').addEventListener('click', cancelMove);
  $('#btn-move-here').addEventListener('click', confirmMove);
  $('#btn-pick-cancel').addEventListener('click', () => { if (waiting) endPlacing(); else endPickMode(); });
  $('#btn-pick-here').addEventListener('click', () => {
    endPickMode();
    const c = map.getCenter();
    newPlaceAt(c.lat, c.lng);
  });
  initPhotoInput($('#pick-photo-input'), { ...picking, onPicked: addFromPhotos });

  $('#btn-list').addEventListener('click', () => toggleList($('#list-panel').classList.contains('hidden')));
  $('#list-year').addEventListener('change', (e) => { year = e.target.value; renderList(); refresh(); });
  $('#list-region').addEventListener('change', (e) => { region = e.target.value; renderList(); });
  document.querySelectorAll('#seg-filter button').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    renderList();
  }));

  await refresh();
  repairThumbs();
  backfillRegions();
}

// Places added without a Mapy.com key (or offline) have no region yet:
// look a few up in the background so the stats can count them.
let backfilling = false;
async function backfillRegions() {
  if (backfilling) return;
  backfilling = true;
  try {
    const todo = places.filter((p) => (!p.region && !p.regionChecked)
      || ((!p.countryCode || p.countryCode === 'CZ') && !czRegionOf(p) && !p.krajChecked)).slice(0, 20);
    let changed = 0;
    for (const p of todo) {
      const geo = await reverseGeocode(p.lat, p.lon);
      if (!geo.region && !geo.country) continue; // no key or offline: try again later
      const cur = await store.getPlaceRaw(p.id); // may have been edited or moved meanwhile
      if (!cur || cur.deletedAt || cur.lat !== p.lat || cur.lon !== p.lon) continue;
      await store.putPlace({
        ...cur,
        municipality: cur.municipality || geo.municipality || null,
        region: geo.region || cur.region || null,
        district: geo.district || cur.district || null,
        regions: geo.regions || [],
        country: cur.country || geo.country || null,
        countryCode: cur.countryCode || geo.countryCode || null,
        regionChecked: true,
        krajChecked: true,
      });
      changed++;
    }
    if (changed) await refresh();
  } finally {
    backfilling = false;
  }
}

// Rebuild previews that are missing (e.g. lost by an old iOS Safari bug).
let repairing = false;
async function repairThumbs() {
  if (repairing) return;
  repairing = true;
  try {
    const ids = await store.photosNeedingThumb();
    let fixed = 0;
    for (const id of ids) {
      const blob = await store.getOriginal(id);
      if (!blob) continue;
      try {
        const { thumb } = await makeThumb(blob);
        if (thumb) { await store.setThumb(id, thumb); fixed++; }
      } catch (e) {
        console.warn('cannot rebuild preview', id, e);
      }
    }
    if (fixed) await refresh();
  } finally {
    repairing = false;
  }
}

// Settings > Check photos: rebuild every preview from its original and report.
export async function checkPhotos(onProgress) {
  const health = await store.photoHealth();
  const r = { total: health.length, ok: 0, rebuilt: 0, noOriginal: [], failed: [], types: new Map(), copies: 0 };
  // what takes the space: count and bytes by format, and the same file twice
  const seen = new Set();
  for (const h of health) {
    if (h.bytes <= 0) continue;
    const type = (h.type || '?').replace(/^image\/(x-adobe-)?/, '').toUpperCase();
    const sum = r.types.get(type) || { count: 0, bytes: 0 };
    r.types.set(type, { count: sum.count + 1, bytes: sum.bytes + h.bytes });
    const same = `${h.name}|${h.bytes}|${h.takenAt}`;
    if (seen.has(same)) r.copies++; else seen.add(same);
  }
  let n = 0;
  for (const h of health) {
    onProgress?.(++n, health.length);
    if (!h.originalOk) { r.noOriginal.push(h.name || h.id); continue; }
    // a format the app can't draw (RAW): its preview came from the phone
    if (h.hasThumb && !/jpe?g|png|webp|gif|hei[cf]/.test(h.type || 'jpeg')) { r.ok++; continue; }
    try {
      const blob = await store.getOriginal(h.id);
      const { thumb } = await makeThumb(blob);
      if (!thumb || !thumb.size) throw new Error('empty preview');
      await store.setThumb(h.id, thumb);
      r.rebuilt++;
      r.ok++;
    } catch (e) {
      r.failed.push(`${h.name || h.id} (${e.message})`);
    }
  }
  await refresh();
  return r;
}

// After an import the new places must not stay hidden by the filter.
export function reload(imported) {
  if (imported === true) {
    tripOnMap = null;
    year = '';
    unhide({ status: 'visited', categories: activeCats().map((c) => c.id) });
    unhide({ status: 'visited' });
  }
  return refresh();
}

// A category was switched on or off in the settings: the filter lets it through.
export function categorySwitched(id) {
  hiddenCats.delete(id);
  saveHidden();
  return refresh();
}

export function rerender() {
  // language changed: redraw what shows text
  refresh();
}
