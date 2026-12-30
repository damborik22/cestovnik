// All storage goes through this module (IndexedDB on the phone).
// Swapping to local + cloud sync later should only touch this file.
//
// places:     { id, name, lat, lon, status: 'visited'|'wish', date, notes,
//               visits: [{ id, date, trip, note }] (see visits.js; date = the latest),
//               municipality, region, country, countryCode, coverPhotoId,
//               createdAt, updatedAt, deletedAt }
// photos:     { id, placeId, visitId (or null: sorted by date), thumbData (small JPEG as ArrayBuffer or null), name, type, size,
//               width, height, takenAt, lat, lon, createdAt, updatedAt, deletedAt }
// photoData:  { id, data (ArrayBuffer of the ORIGINAL file, untouched), type }
//             in the installed app instead { id, file, size, type }: the
//             original is a normal file on the phone (see files.js)
//
// Binary data is stored as ArrayBuffers, never Blobs: iOS Safari can lose
// Blobs kept in IndexedDB (they turn into unreadable "?" images). Callers
// still get and give `thumb` as a Blob; the conversion happens here.
//
// Originals are kept apart from metadata so lists never load them, and they
// map one-to-one onto a cloud table + file bucket later. Deletes are soft
// (deletedAt) so a future sync can pass them on; the original bytes are
// removed right away to free space.
//
// Files and records can't be written in one step, so the order matters: a file
// is complete on disk before a record points to it, and a record is gone
// before its file is deleted. A crash in between leaves at most a spare file,
// never a record without its photo.
import * as files from './files.js';
import { settings, saveSettings } from './settings.js';

const { hasFiles } = files;

const DB_NAME = 'cestovnik';
const DB_VERSION = 2;

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('places')) {
          db.createObjectStore('places', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('photos')) {
          const s = db.createObjectStore('photos', { keyPath: 'id' });
          s.createIndex('placeId', 'placeId');
        }
        if (!db.objectStoreNames.contains('photoData')) {
          db.createObjectStore('photoData', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // iOS can drop the connection while the app is in the background:
        // forget it so the next call opens a fresh one
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => { dbPromise = null; reject(new Error('Database is blocked by another tab')); };
    }).then(async (db) => {
      // migrations run once per app version and must never block the app
      if (localStorage.getItem('migrated') !== '2') {
        try {
          await migrateV1(db);
          await migrateThumbs(db);
          localStorage.setItem('migrated', '2');
        } catch (e) {
          console.warn('migration failed, will retry next start', e);
        }
      }
      if (hasFiles) await recover(db);
      return db;
    }).catch((e) => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

// Run fn(db); if the connection turned out to be dead, reopen and try once more.
async function withDb(fn) {
  try {
    return await fn(await open());
  } catch (e) {
    if (e && (e.name === 'InvalidStateError' || e.name === 'UnknownError')) {
      dbPromise = null;
      return fn(await open());
    }
    throw e;
  }
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const now = () => new Date().toISOString();
const live = (r) => r && !r.deletedAt;

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

// Version 1 kept the original File inside the photo record. Move it out.
async function migrateV1(db) {
  const photos = await reqP(db.transaction('photos').objectStore('photos').getAll());
  for (const p of photos.filter((x) => x.blob)) {
    let data;
    try {
      data = await p.blob.arrayBuffer();
    } catch (e) {
      console.warn('original unreadable, keeping record', p.id, e);
      continue;
    }
    // iOS may hand back an empty or short buffer instead of failing:
    // then keep the old record untouched rather than store a broken copy
    if (!data.byteLength || (p.blob.size && data.byteLength !== p.blob.size)) {
      console.warn('original read incompletely, keeping record', p.id);
      continue;
    }
    const { blob, ...meta } = p;
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photoData').put({ id: p.id, data, type: blob.type || p.type || 'image/jpeg' });
    tx.objectStore('photos').put({ ...meta, updatedAt: meta.updatedAt || meta.createdAt });
    await done(tx);
  }
}

// Thumbnails used to be Blobs. Convert them; ones iOS has lost get rebuilt
// from the original later (needsThumb).
async function migrateThumbs(db) {
  const photos = await reqP(db.transaction('photos').objectStore('photos').getAll());
  for (const p of photos.filter((x) => 'thumb' in x)) {
    const { thumb, ...rec } = p;
    rec.thumbData = null;
    if (thumb) {
      try {
        const buf = await thumb.arrayBuffer();
        if (buf.byteLength) rec.thumbData = buf; else rec.needsThumb = true;
      } catch {
        rec.needsThumb = true;
      }
    }
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').put(rec);
    await done(tx);
  }
}

/* ---------------- files on the phone (installed app) ---------------- */

// Originals saved in the database by older versions: move them to files, one
// at a time. The database copy goes only after the file was read back and is
// identical. Interrupted or failed ones are simply tried again next start.
let moving = null;
export function moveOriginalsToFiles() {
  if (!hasFiles) return Promise.resolve(0);
  moving ??= moveAll().finally(() => { moving = null; });
  return moving;
}

async function moveAll() {
  const ids = await withDb((db) => reqP(db.transaction('photoData').objectStore('photoData').getAllKeys()));
  let moved = 0;
  for (const id of ids) {
    try {
      if (await moveOne(id)) moved++;
    } catch (e) {
      console.warn('original not moved to a file yet', id, e);
      if (/quota/i.test(e.message || '')) break; // phone is full: keep the rest where it is
    }
  }
  if (moved) changed();
  return moved;
}

async function moveOne(id) {
  const rec = await getPhotoData(id);
  if (!rec?.data?.byteLength) return false; // already a file
  const file = files.photoFile(id, rec.type);
  await files.savePhotoFile(file, rec.data);
  const copy = new Uint8Array(await files.readPhotoFile(file));
  const orig = new Uint8Array(rec.data);
  if (copy.length !== orig.length || copy.some((b, i) => b !== orig[i])) throw new Error('copy differs');
  const state = await withDb(async (db) => {
    const tx = db.transaction('photoData', 'readwrite');
    const s = tx.objectStore('photoData');
    let result = 'gone';
    const r = s.get(id);
    r.onsuccess = () => {
      if (!r.result) return; // deleted meanwhile
      if (r.result.file) { result = 'kept'; return; }
      s.put({ id, file, size: orig.length, type: rec.type });
      result = 'moved';
    };
    await done(tx);
    return result;
  });
  // deleted meanwhile, and not put back by a restore either
  if (state === 'gone' && !(await getPhotoData(id))) await files.removePhotoFile(file);
  return state === 'moved';
}

// A copy of all records (no pictures) kept as a file next to the originals, so
// the photos still have their places if iOS ever clears the database.
let copyTimer = null;
let copyOff = false;
export function changed() {
  if (!hasFiles || copyOff) return;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(saveCopy, 2000);
}

export async function saveCopy() {
  clearTimeout(copyTimer);
  copyTimer = null;
  if (!hasFiles) return;
  try {
    const { places, photos } = await withDb(async (db) => {
      const tx = db.transaction(['places', 'photos']);
      const [a, b] = await Promise.all([reqP(tx.objectStore('places').getAll()), reqP(tx.objectStore('photos').getAll())]);
      return { places: a, photos: b.map(({ thumbData, thumb, blob, ...rec }) => rec) };
    });
    if (!copyOff && (places.length || photos.length)) await files.writeDiary(JSON.stringify({ version: 1, places, photos, ownCategories: settings.own }));
  } catch (e) {
    console.warn('copy of the diary not saved', e);
  }
}

if (hasFiles) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && copyTimer) saveCopy();
  });
}

// An empty database although a copy exists means iOS cleared it (deleting
// every place in the app still leaves its records): fill it from the copy.
async function recover(db) {
  const tx = db.transaction(['places', 'photos']);
  const counts = await Promise.all([reqP(tx.objectStore('places').count()), reqP(tx.objectStore('photos').count())]);
  if (counts[0] || counts[1]) return;
  try {
    const text = await files.readDiary();
    if (!text) return;
    const copy = JSON.parse(text);
    const onDisk = new Map((await files.listPhotoFiles()).map((f) => [f.slice(0, f.lastIndexOf('.')), f]));
    const sizes = new Map();
    for (const p of copy.photos) {
      if (!p.deletedAt && onDisk.has(p.id)) sizes.set(p.id, await files.photoFileSize(onDisk.get(p.id)));
    }
    const w = db.transaction(['places', 'photos', 'photoData'], 'readwrite');
    copy.places.forEach((p) => w.objectStore('places').put(p));
    copy.photos.forEach((p) => {
      w.objectStore('photos').put({ ...p, thumbData: null, ...(p.deletedAt ? {} : { needsThumb: true }) });
      if (sizes.has(p.id)) {
        w.objectStore('photoData').put({ id: p.id, file: onDisk.get(p.id), size: sizes.get(p.id), type: p.type || 'image/jpeg' });
      }
    });
    await done(w);
    if (!settings.own.length && Array.isArray(copy.ownCategories)) saveSettings({ own: copy.ownCategories });
    console.warn(`diary recovered from its copy: ${copy.places.length} places, ${copy.photos.length} photos`);
  } catch (e) {
    copyOff = true; // don't overwrite a copy we could not read
    console.error('diary copy could not be read', e);
  }
}

// Puts the original in its file and returns the record pointing to it, or the
// record holding the bytes in the browser. source: ArrayBuffer or PickedPhoto.
async function dataRecord(id, type, source) {
  if (!hasFiles) return { id, data: source, type };
  const file = files.photoFile(id, type);
  return { id, file, size: await files.savePhotoFile(file, source), type };
}

/* ---------------- records ---------------- */

// record as stored -> record as callers see it
function fromDb(rec) {
  if (!rec) return rec;
  const { thumbData, ...out } = rec;
  out.thumb = thumbData?.byteLength ? new Blob([thumbData], { type: 'image/jpeg' }) : null;
  return out;
}

// record as callers give it -> record as stored (call BEFORE opening a transaction)
async function toDb(meta) {
  const { thumb, ...rec } = meta;
  rec.thumbData = thumb ? await thumb.arrayBuffer() : (meta.thumbData || null);
  return rec;
}

/* ---------------- places ---------------- */

export function allPlaces() {
  return withDb(async (db) => (await reqP(db.transaction('places').objectStore('places').getAll())).filter(live));
}

export function getPlace(id) {
  return withDb(async (db) => {
    const p = await reqP(db.transaction('places').objectStore('places').get(id));
    return live(p) ? p : null;
  });
}

// A user edit: stamps updatedAt.
export function savePlace(place) {
  const t = now();
  return putPlace({ ...place, id: place.id || uuid(), createdAt: place.createdAt || t, updatedAt: t });
}

// Raw write that keeps timestamps as given (import, sync).
export function putPlace(place) {
  return withDb(async (db) => {
    const tx = db.transaction('places', 'readwrite');
    tx.objectStore('places').put(place);
    await done(tx);
    changed();
    return place;
  });
}

// Deletes an original's record; its file name (if any) goes to `gone`, to be
// deleted once the transaction is through.
function removeOriginal(data, id, gone) {
  const r = data.get(id);
  r.onsuccess = () => {
    if (r.result?.file) gone.push(r.result.file);
    data.delete(id);
  };
}

export function deletePlace(id) {
  return withDb(async (db) => {
    const t = now();
    const tx = db.transaction(['places', 'photos', 'photoData'], 'readwrite');
    const places = tx.objectStore('places');
    const photos = tx.objectStore('photos');
    const data = tx.objectStore('photoData');
    const gone = [];
    const pr = places.get(id);
    pr.onsuccess = () => { if (pr.result) places.put({ ...pr.result, deletedAt: t, updatedAt: t }); };
    const ph = photos.index('placeId').getAll(id);
    ph.onsuccess = () => ph.result.forEach((p) => {
      photos.put({ ...p, thumbData: null, deletedAt: t, updatedAt: t });
      removeOriginal(data, p.id, gone);
    });
    await done(tx);
    changed();
    for (const file of gone) await files.removePhotoFile(file);
  });
}

// Saves `place` with the photos of the place `goneId` (if any) added, and
// deletes that place; all in one step, so no photo can be lost on the way.
// visitOf: photo id -> visit id; photos not in it are sorted by date.
export function joinPlaces(place, goneId, visitOf) {
  return withDb(async (db) => {
    const t = now();
    const tx = db.transaction(['places', 'photos'], 'readwrite');
    const places = tx.objectStore('places');
    const photos = tx.objectStore('photos');
    places.put({ ...place, updatedAt: t });
    if (goneId) {
      const old = places.get(goneId);
      old.onsuccess = () => { if (old.result) places.put({ ...old.result, deletedAt: t, updatedAt: t, mergedInto: place.id }); };
    }
    for (const id of [place.id, goneId].filter(Boolean)) {
      const r = photos.index('placeId').getAll(id);
      r.onsuccess = () => r.result.filter(live).forEach((p) => {
        photos.put({ ...p, placeId: place.id, visitId: visitOf.get(p.id) || null, updatedAt: t });
      });
    }
    await done(tx);
    changed();
  });
}

// After a restore: photos added on another phone to a place that was merged
// here (or the other way round) follow it to the place it became part of.
export function followMerged() {
  return withDb(async (db) => {
    const tx = db.transaction(['places', 'photos'], 'readwrite');
    const list = tx.objectStore('places').getAll();
    list.onsuccess = () => {
      const byId = new Map(list.result.map((p) => [p.id, p]));
      const photos = tx.objectStore('photos');
      for (const from of list.result.filter((p) => p.deletedAt && p.mergedInto)) {
        const seen = new Set();
        let to = from;
        while (to?.deletedAt && to.mergedInto && !seen.has(to.id)) { seen.add(to.id); to = byId.get(to.mergedInto); }
        if (!live(to)) continue;
        const r = photos.index('placeId').getAll(from.id);
        r.onsuccess = () => r.result.filter(live).forEach((p) => {
          photos.put({ ...p, placeId: to.id, visitId: null, updatedAt: now() });
        });
      }
    };
    await done(tx);
    changed();
  });
}

/* ---------------- photos ---------------- */

const byTaken = (a, b) => (a.takenAt || a.createdAt || '').localeCompare(b.takenAt || b.createdAt || '');

// Metadata + thumbnails only; originals are loaded one at a time with getOriginal.
export function photosFor(placeId) {
  return withDb(async (db) => {
    const list = await reqP(db.transaction('photos').objectStore('photos').index('placeId').getAll(placeId));
    return list.filter(live).sort(byTaken).map(fromDb);
  });
}

export function allPhotos() {
  return withDb(async (db) => (await reqP(db.transaction('photos').objectStore('photos').getAll())).filter(live).map(fromDb));
}

// placeId -> { thumb, count } using the place's cover photo, else its earliest photo.
export async function photoSummary(places) {
  const photos = await allPhotos();
  const cover = new Map(places.map((p) => [p.id, p.coverPhotoId]));
  const out = new Map();
  // the cover photo if it has a preview, else the earliest photo that has one
  for (const ph of photos.sort(byTaken)) {
    const cur = out.get(ph.placeId) || { thumb: null, count: 0, isCover: false };
    out.set(ph.placeId, cur);
    cur.count += 1;
    if (!ph.thumb || cur.isCover) continue;
    if (cover.get(ph.placeId) === ph.id) { cur.thumb = ph.thumb; cur.isCover = true; } else if (!cur.thumb) cur.thumb = ph.thumb;
  }
  return out;
}

// meta: photo record without data; source: the original, as an ArrayBuffer or
// a PickedPhoto (files.js). A photo is never half-saved.
export async function addPhoto(meta, source) {
  const t = now();
  const p = await toDb({ ...meta, id: meta.id || uuid(), createdAt: meta.createdAt || t, updatedAt: t, deletedAt: null });
  const data = await dataRecord(p.id, p.type || 'image/jpeg', source);
  return withDb(async (db) => {
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photoData').put(data);
    tx.objectStore('photos').put(p);
    await done(tx);
    changed();
    return fromDb(p);
  });
}

// The original file as a Blob (or null if missing).
export async function getOriginal(id) {
  const r = await getPhotoData(id);
  if (!r) return null;
  if (!r.file) return new Blob([r.data], { type: r.type });
  if (await files.photoFileSize(r.file) <= 0) return null;
  return new Blob([await files.readPhotoFile(r.file)], { type: r.type });
}

export function deletePhoto(id) {
  return withDb(async (db) => {
    const t = now();
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    const photos = tx.objectStore('photos');
    const r = photos.get(id);
    r.onsuccess = () => { if (r.result) photos.put({ ...r.result, thumbData: null, deletedAt: t, updatedAt: t }); };
    const gone = [];
    removeOriginal(tx.objectStore('photoData'), id, gone);
    await done(tx);
    changed();
    for (const file of gone) await files.removePhotoFile(file);
  });
}

/* ---------------- backup / sync helpers (keep timestamps, include deleted) ---------------- */

export function everything() {
  return withDb(async (db) => {
    const tx = db.transaction(['places', 'photos']);
    const [places, photos] = await Promise.all([
      reqP(tx.objectStore('places').getAll()),
      reqP(tx.objectStore('photos').getAll()),
    ]);
    return { places, photos: photos.map(fromDb) };
  });
}

// { data: ArrayBuffer, type } or { file, size, type } of an original, or null.
export function getPhotoData(id) {
  return withDb(async (db) => (await reqP(db.transaction('photoData').objectStore('photoData').get(id))) || null);
}

export function getPlaceRaw(id) {
  return withDb((db) => reqP(db.transaction('places').objectStore('places').get(id)));
}

export function getPhotoMeta(id) {
  return withDb(async (db) => fromDb(await reqP(db.transaction('photos').objectStore('photos').get(id))));
}

// Bytes of the original really there right now (0 = missing).
export async function originalSize(id) {
  const r = await getPhotoData(id);
  if (r?.file) return Math.max(0, await files.photoFileSize(r.file));
  return r?.data?.byteLength ?? 0;
}

// Raw write of a photo record (timestamps as given) and, if given, its original.
export async function putPhoto(meta, source) {
  const rec = await toDb(meta);
  const data = source && !meta.deletedAt ? await dataRecord(meta.id, meta.type || 'image/jpeg', source) : null;
  return withDb(async (db) => {
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photos').put(rec);
    const gone = [];
    const s = tx.objectStore('photoData');
    const old = s.get(meta.id);
    old.onsuccess = () => {
      const file = old.result?.file;
      if (file && (meta.deletedAt || (data && data.file !== file))) gone.push(file);
      if (meta.deletedAt) s.delete(meta.id); else if (data) s.put(data);
    };
    await done(tx);
    changed();
    for (const file of gone) await files.removePhotoFile(file);
  });
}

export async function hasPhotoData(id) {
  if (hasFiles) return (await originalSize(id)) > 0;
  return withDb(async (db) => (await reqP(db.transaction('photoData').objectStore('photoData').count(id))) > 0);
}

/* ---------------- thumbnail repair ---------------- */

export function photosNeedingThumb() {
  return withDb(async (db) => (await reqP(db.transaction('photos').objectStore('photos').getAll()))
    .filter((p) => live(p) && (p.needsThumb || !p.thumbData?.byteLength)).map((p) => p.id));
}

export async function setThumb(id, thumb) {
  const thumbData = thumb ? await thumb.arrayBuffer() : null;
  return withDb(async (db) => {
    const tx = db.transaction('photos', 'readwrite');
    const s = tx.objectStore('photos');
    const r = s.get(id);
    r.onsuccess = () => {
      if (!r.result) return;
      const { needsThumb, thumb: oldBlob, ...rec } = r.result;
      s.put({ ...rec, thumbData, ...(thumbData ? {} : { needsThumb: true }) });
    };
    await done(tx);
  });
}

// Ties a photo to a visit of its place (see visits.js).
export function setPhotoVisit(id, visitId) {
  return withDb(async (db) => {
    const tx = db.transaction('photos', 'readwrite');
    const s = tx.objectStore('photos');
    const r = s.get(id);
    r.onsuccess = () => { if (r.result) s.put({ ...r.result, visitId, updatedAt: now() }); };
    await done(tx);
    changed();
  });
}

// Latest change time and first creation time, without loading any binary data.
export function changeTimes() {
  return withDb(async (db) => {
    let latest = '';
    let first = '';
    const tx = db.transaction(['places', 'photos']);
    for (const name of ['places', 'photos']) {
      await new Promise((resolve, reject) => {
        const req = tx.objectStore(name).openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) { resolve(); return; }
          const v = c.value;
          if ((v.updatedAt || '') > latest) latest = v.updatedAt;
          if (name === 'places' && v.createdAt && (!first || v.createdAt < first)) first = v.createdAt;
          c.continue();
        };
        req.onerror = () => reject(req.error);
      });
    }
    return { latest, first };
  });
}

// Health of every live photo: is the original there and complete?
export async function photoHealth() {
  const photos = await allPhotos();
  const out = [];
  for (const p of photos) {
    const bytes = await originalSize(p.id);
    out.push({
      id: p.id,
      name: p.name,
      type: p.type,
      takenAt: p.takenAt,
      placeId: p.placeId,
      hasThumb: !!p.thumb,
      originalOk: bytes > 0 && (!p.size || bytes === p.size),
      bytes,
      size: p.size,
    });
  }
  return out;
}
