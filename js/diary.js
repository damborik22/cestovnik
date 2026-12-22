// The travel diary: pins, place detail, editor, photo viewer, list and search.
import { t, getLang } from './i18n.js';
import * as store from './store.js';
import { importPhoto, makeThumb, initPhotoInput, originalSource } from './photos.js';
import { reverseGeocode, searchPlaces } from './geo.js';
import { renderStats, czRegionOf, czRegionLabel, regionGroup, CZ_REGIONS } from './stats.js';
import { CATEGORIES, placeCats, catLabel, category } from './categories.js';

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
// Categories switched off in the filter (ids, plus NONE for places without one).
// Kept on the phone so the map looks the same next time.
const NONE = '_none';
let hiddenCats = new Set();
try {
  const ok = new Set([...CATEGORIES.map((c) => c.id), NONE]);
  hiddenCats = new Set((JSON.parse(localStorage.getItem('hiddenCats') || '[]') || []).filter((id) => ok.has(id)));
} catch { /* bad value: show everything */ }
function saveHidden() { localStorage.setItem('hiddenCats', JSON.stringify([...hiddenCats])); }

function inCat(p) {
  const ids = (p.categories || []).filter((id) => category(id));
  return ids.length ? ids.some((id) => !hiddenCats.has(id)) : !hiddenCats.has(NONE);
}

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

function regionLine(p) {
  return [p.municipality !== p.name ? p.municipality : null, czRegionLabel(p, getLang()) || p.region,
    p.countryCode && p.countryCode !== 'CZ' ? p.country : null].filter(Boolean).join(', ');
}

function openSheet(id) {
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

async function refresh() {
  places = await store.allPlaces();
  summary = await store.photoSummary(places);
  pinUrls.forEach((u) => URL.revokeObjectURL(u));
  pinUrls = [];
  markers.forEach((m) => m.remove());
  markers.clear();
  for (const p of places) {
    const thumb = summary.get(p.id)?.thumb;
    if (!inCat(p)) continue;
    // with a category the circle takes its colour (visited places show their photo)
    const main = placeCats(p)[0];
    const inner = thumb
      ? `<img src="${tracked(pinUrls, thumb)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'dot'}))">`
      : main ? `<span class="pin-icon">${main.icon}</span>`
        : (p.status === 'wish' ? '<span>★</span>' : '<i class="dot"></i>');
    const icon = L.divIcon({
      className: `pin pin-${p.status}${main ? ' pin-cat' : ''}`,
      html: `<div class="pin-body"${main ? ` style="background:${main.color};--pc:${main.color}"` : ''}>${inner}</div>`,
      iconSize: [36, 44],
      iconAnchor: [18, 42],
    });
    const m = L.marker([p.lat, p.lon], { icon, title: p.name, riseOnHover: true })
      .addTo(map)
      .on('click', () => { if (!moving) showPlace(p.id); });
    markers.set(p.id, m);
  }
  if (!$('#list-panel').classList.contains('hidden')) renderList();
  $('#btn-list').classList.toggle('filtered', hiddenCats.size > 0);
  $('#btn-filter').classList.toggle('filtered', hiddenCats.size > 0);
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
  if (!inCat(p)) { showCatsOf(p); await refresh(); }
  const photos = await store.photosFor(id);
  detailUrls.forEach((u) => URL.revokeObjectURL(u));
  detailUrls = [];
  viewerPhotos = photos;

  const el = $('#detail-body');
  el.innerHTML = `
    <div class="detail-head">
      <span class="chip chip-${p.status}">${p.status === 'wish' ? t('status_wish') : t('status_visited')}</span>
      ${placeCats(p).map((c) => `<span class="chip chip-cat" style="background:${c.color}">${c.icon} ${esc(catLabel(c))}</span>`).join('')}
      <h2>${esc(p.name) || t('unnamed')}</h2>
      <p class="muted">${esc([p.date ? fmtDate(p.date) : '', regionLine(p)].filter(Boolean).join(' · '))}</p>
    </div>
    ${p.notes ? `<p class="notes">${esc(p.notes).replace(/\n/g, '<br>')}</p>` : ''}
    ${photos.length ? `<div class="photo-grid">${photos.map((ph, i) => `
      <button class="ph" data-i="${i}"><img src="${tracked(detailUrls, ph.thumb)}" alt=""></button>`).join('')}
    </div>` : ''}
  `;
  el.querySelectorAll('.ph').forEach((b) => b.addEventListener('click', () => openViewer(Number(b.dataset.i))));
  $('#btn-detail-edit').onclick = () => openEditor(p, photos);
  $('#btn-detail-nav').href = `https://mapy.com/fnc/v1/route?end=${p.lon},${p.lat}&routeType=car_fast&navigate=true`;
  openSheet('#sheet-detail');
  map.panTo([p.lat, p.lon]);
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
  $('#edit-cover-hint').classList.toggle('hidden', !several);
  grid.innerHTML = draftPhotos.map((ph, i) => ph.removed ? '' : `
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
  el.innerHTML = CATEGORIES.map((c) => {
    const on = draftCats.includes(c.id);
    return `<button type="button" class="cat-chip${on ? ' on' : ''}" data-id="${c.id}"
      style="--c:${c.color}">${c.icon} ${esc(catLabel(c))}${draftCats[0] === c.id && draftCats.length > 1 ? ' •' : ''}</button>`;
  }).join('');
  el.querySelectorAll('.cat-chip').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    draftCats = draftCats.includes(id) ? draftCats.filter((x) => x !== id) : [...draftCats, id];
    renderDraftCats();
  }));
}

function setStatusSeg(status) {
  document.querySelectorAll('#seg-status button').forEach((b) => {
    b.classList.toggle('active', b.dataset.status === status);
  });
}

function stagedEntry(rec) {
  return { id: rec.meta.id, thumb: rec.meta.thumb, takenAt: rec.meta.takenAt, file: rec.file, meta: rec.meta, isNew: true, removed: false };
}

function openEditor(place, photos = [], staged = []) {
  if (moving) return;
  draft = { ...place };
  draftPhotos = [
    ...photos.map((ph) => ({ id: ph.id, thumb: ph.thumb, takenAt: ph.takenAt, isNew: false, removed: false })),
    ...staged.map(stagedEntry),
  ];
  $('#edit-title').textContent = place.id ? t('edit_place') : t('new_place');
  $('#edit-name').value = draft.name || '';
  $('#edit-date').value = draft.date || '';
  $('#edit-notes').value = draft.notes || '';
  $('#edit-where').textContent = regionLine(draft) || `${draft.lat.toFixed(5)}, ${draft.lon.toFixed(5)}`;
  setStatusSeg(draft.status || 'visited');
  draftCats = (draft.categories || []).filter((id) => category(id));
  renderDraftCats();
  $('#btn-edit-delete').classList.toggle('hidden', !place.id);
  renderDraftPhotos();
  openSheet('#sheet-edit');
}

// Photos in the draft that were not saved: the app's copies aren't needed any
// more. After a cancel, photos from the share menu keep waiting.
function dropUnsaved(cancelled = false) {
  draftPhotos.filter((ph) => ph.isNew)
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

async function saveDraft() {
  if (saving) return;
  saving = true;
  $('#btn-edit-save').disabled = true;
  try {
    const status = $('#seg-status button.active')?.dataset.status || 'visited';
    const saved = await store.savePlace({
      ...draft,
      name: $('#edit-name').value.trim(),
      date: $('#edit-date').value || null,
      notes: $('#edit-notes').value.trim(),
      status,
      categories: [...draftCats],
      coverPhotoId: coverId(),
    });
    // from here on a retried save updates this place instead of creating another
    draft = saved;
    for (const ph of draftPhotos) {
      if (ph.isNew && !ph.removed) {
        // one original in memory at a time
        await store.addPhoto({ ...ph.meta, placeId: saved.id }, await originalSource(ph.file));
        ph.isNew = false;
      } else if (!ph.isNew && ph.removed && !ph.deleted) {
        await store.deletePhoto(ph.id);
        ph.deleted = true;
      }
    }
    dropUnsaved();
    closeSheet('#sheet-edit');
    if (!inCat({ categories: draftCats })) showCatsOf({ categories: draftCats }); // else the saved place would vanish
    await refresh();
    await showPlace(saved.id);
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
  } catch (e) {
    console.error(e);
    banner(t('save_failed', e.message || e), 6000);
  }
}

function initEditor() {
  document.querySelectorAll('#seg-status button').forEach((b) => {
    b.addEventListener('click', () => setStatusSeg(b.dataset.status));
  });
  initPhotoInput($('#edit-photo-input'), { ...picking, onPicked: async (files) => {
    const recs = await addFilesToDraft(files);
    recs.forEach((rec) => draftPhotos.push(stagedEntry(rec)));
    // first photos of a place without a date: use the photo date
    if (!$('#edit-date').value) {
      const d = recs.map((r) => r.meta.takenAt).filter(Boolean).sort()[0];
      if (d) $('#edit-date').value = d.slice(0, 10);
    }
    renderDraftPhotos();
  } });
  $('#btn-edit-save').addEventListener('click', saveDraft);
  $('#btn-edit-delete').addEventListener('click', deleteDraft);
  $('#btn-edit-cancel').addEventListener('click', () => { dropUnsaved(true); closeSheet('#sheet-edit'); });
}

/* ---------------- adding places ---------------- */

async function newPlaceAt(lat, lon, extra = {}, staged = []) {
  if (moving) return;
  const place = { lat, lon, status: 'visited', date: today(), name: '', notes: '', ...extra };
  openEditor(place, [], staged);
  // fill in the name and region in the background
  const geo = await reverseGeocode(lat, lon);
  if (draft && draft.lat === lat && draft.lon === lon && !draft.id) {
    Object.assign(draft, {
      municipality: geo.municipality || null,
      region: geo.region || null,
      district: geo.district || null,
      regions: geo.regions || [],
      country: geo.country || null,
      countryCode: geo.countryCode || null,
    });
    if (!$('#edit-name').value && (extra.name || geo.name)) $('#edit-name').value = extra.name || geo.name;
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
  if (!$('#edit-name').value && geo.name) $('#edit-name').value = geo.name;
  $('#edit-where').textContent = regionLine(target) || $('#edit-where').textContent;
}

function startPickMode() {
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

// Fills the region menu with the regions these places are in.
function renderRegionMenu(list) {
  const counts = new Map();
  list.forEach((p) => { const g = regionGroup(p); counts.set(g, (counts.get(g) || 0) + 1); });
  const lang = getLang();
  const kraje = CZ_REGIONS.map((r) => ({ key: r.key, label: lang === 'cs' ? r.cs : r.en }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));
  const rows = [...kraje, { key: 'abroad', label: t('region_abroad') }, { key: 'unknown', label: t('region_unknown') }]
    .filter((r) => counts.has(r.key) || r.key === region);
  const sel = $('#list-region');
  sel.replaceChildren(new Option(t('region_all'), ''),
    ...rows.map((r) => new Option(`${r.label} (${counts.get(r.key) || 0})`, r.key)));
  sel.value = region;
  sel.classList.toggle('on', !!region);
  sel.classList.toggle('hidden', !places.length);
}

function renderList() {
  listUrls.forEach((u) => URL.revokeObjectURL(u));
  listUrls = [];
  const off = hiddenCats.size;
  $('#list-filter-note').classList.toggle('hidden', !off);
  $('#list-filter-note span').textContent = t('filter_note', off);
  const shown = places.filter((p) => (filter === 'all' || p.status === filter) && inCat(p));
  renderRegionMenu(shown);
  const items = shown
    .filter((p) => !region || regionGroup(p) === region)
    .sort((a, b) => (b.date || b.createdAt).localeCompare(a.date || a.createdAt));
  document.querySelectorAll('#seg-filter button').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === filter);
  });
  renderStats($('#stats'), places, summary, getLang());
  const ul = $('#list-ul');
  if (!items.length) {
    ul.innerHTML = `<li class="empty">${t(places.length ? 'list_no_match' : 'list_empty')}</li>`;
    return;
  }
  ul.innerHTML = items.map((p) => {
    const th = summary.get(p.id)?.thumb;
    const n = summary.get(p.id)?.count || 0;
    return `<li data-id="${p.id}">
      <div class="li-thumb li-${p.status}">${th ? `<img src="${tracked(listUrls, th)}" alt="">` : (p.status === 'wish' ? '★' : '●')}</div>
      <div class="li-text">
        <b>${esc(p.name) || t('unnamed')}</b>
        <span>${esc([p.date ? fmtDate(p.date) : '', regionLine(p)].filter(Boolean).join(' · '))}</span>
      </div>
      ${n ? `<span class="li-count">📷 ${n}</span>` : ''}
    </li>`;
  }).join('');
  ul.querySelectorAll('li[data-id]').forEach((li) => li.addEventListener('click', () => {
    toggleList(false);
    showPlace(li.dataset.id);
  }));
}

// Filter sheet: switch categories on and off (map and list).
function showCatsOf(p) {
  const ids = (p.categories || []).filter((id) => category(id));
  (ids.length ? ids : [NONE]).forEach((id) => hiddenCats.delete(id));
  saveHidden();
}

function renderFilter() {
  const counts = new Map();
  places.forEach((p) => {
    const ids = (p.categories || []).filter((id) => category(id));
    (ids.length ? ids : [NONE]).forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
  });
  const rows = [...CATEGORIES.map((c) => ({ id: c.id, icon: c.icon, color: c.color, label: catLabel(c) })),
    { id: NONE, icon: '●', color: '#1e6fd9', label: t('no_category') }];
  const el = $('#filter-list');
  el.innerHTML = rows.map((r) => `
    <button type="button" class="filter-row${hiddenCats.has(r.id) ? '' : ' on'}" data-id="${r.id}" style="--c:${r.color}">
      <i class="f-dot"></i><span class="f-label">${r.icon} ${esc(r.label)}</span>
      <small>${counts.get(r.id) || 0}</small><span class="switch"></span>
    </button>`).join('');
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

async function runSearch(q) {
  const ul = $('#search-results');
  const seq = ++searchSeq;
  const ql = q.toLowerCase();
  const mine = places.filter((p) => (p.name || '').toLowerCase().includes(ql)).slice(0, 5);
  let remote = [];
  let error = null;
  try { remote = await searchPlaces(q); } catch (e) { error = e.message; }
  if (seq !== searchSeq) return; // a newer search is running
  const rows = [
    ...mine.map((p) => ({ kind: 'mine', p })),
    ...remote.map((r) => ({ kind: 'remote', r })),
  ];
  if (!rows.length) {
    ul.innerHTML = `<li class="muted">${error === 'no-key' ? t('search_needs_key') : t('no_results')}</li>`;
  } else {
    ul.innerHTML = rows.map((row, i) => row.kind === 'mine'
      ? `<li data-i="${i}"><span class="sr-icon">${row.p.status === 'wish' ? '★' : '●'}</span>
          <span><b>${esc(row.p.name)}</b><small>${t('my_place')}</small></span></li>`
      : `<li data-i="${i}"><span class="sr-icon">⌕</span>
          <span><b>${esc(row.r.name)}</b><small>${esc(row.r.sub)}</small></span></li>`).join('')
      + (remote.length ? '<li class="mapy-credit"><img src="https://api.mapy.com/img/api/logo.svg" alt="Mapy.com"></li>' : '');
  }
  ul.classList.remove('hidden');
  ul.querySelectorAll('li[data-i]').forEach((li) => li.addEventListener('click', () => {
    const row = rows[Number(li.dataset.i)];
    clearSearch();
    if (row.kind === 'mine') {
      showPlace(row.p.id);
    } else {
      showSearchResult(row.r);
    }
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
        name: r.name,
        status: b.dataset.status,
        date: b.dataset.status === 'wish' ? null : today(),
        municipality: r.municipality || null,
        region: r.region || null,
        country: r.country || null,
        countryCode: r.countryCode || null,
      });
    });
  });
  resultMarker.on('popupclose', () => { resultMarker?.remove(); resultMarker = null; });
}

function clearSearch() {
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
    if (q.length < 2) { $('#search-results').classList.add('hidden'); return; }
    searchTimer = setTimeout(() => runSearch(q), 350);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(searchTimer); if (input.value.trim()) runSearch(input.value.trim()); }
  });
  $('#search-clear').addEventListener('click', clearSearch);
}

/* ---------------- init ---------------- */

export async function initDiary(theMap, theBanner) {
  map = theMap;
  banner = theBanner;
  initViewer();
  initEditor();
  initLongPress();
  initSearch();

  $('#btn-add').addEventListener('click', startPickMode);
  $('#btn-filter').addEventListener('click', openFilter);
  $('#btn-filter-all').addEventListener('click', () => { hiddenCats.clear(); saveHidden(); refresh(); });
  $('#btn-filter-none').addEventListener('click', () => {
    hiddenCats = new Set([...CATEGORIES.map((c) => c.id), NONE]); saveHidden(); refresh();
  });
  $('#list-filter-note button').addEventListener('click', () => { toggleList(false); openFilter(); });
  $('#btn-edit-move').addEventListener('click', startMove);
  $('#btn-move-cancel').addEventListener('click', cancelMove);
  $('#btn-move-here').addEventListener('click', confirmMove);
  $('#btn-pick-cancel').addEventListener('click', endPickMode);
  $('#btn-pick-here').addEventListener('click', () => {
    endPickMode();
    const c = map.getCenter();
    newPlaceAt(c.lat, c.lng);
  });
  initPhotoInput($('#pick-photo-input'), { ...picking, onPicked: addFromPhotos });

  $('#btn-list').addEventListener('click', () => toggleList($('#list-panel').classList.contains('hidden')));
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
  const r = { total: health.length, ok: 0, rebuilt: 0, noOriginal: [], failed: [] };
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

export function reload() {
  return refresh();
}

export function rerender() {
  // language changed: redraw what shows text
  if (!$('#list-panel').classList.contains('hidden')) renderList();
}
