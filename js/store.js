// All storage goes through this module (IndexedDB on the phone).
// Swapping to local + cloud sync later should only touch this file.
//
// places:     { id, name, lat, lon, status: 'visited'|'wish', date, notes,
//               municipality, region, country, countryCode, coverPhotoId,
//               createdAt, updatedAt, deletedAt }
// photos:     { id, placeId, thumbData (small JPEG as ArrayBuffer or null), name, type, size,
//               width, height, takenAt, lat, lon, createdAt, updatedAt, deletedAt }
// photoData:  { id, data (ArrayBuffer of the ORIGINAL file, untouched), type }
//
// Binary data is stored as ArrayBuffers, never Blobs: iOS Safari can lose
// Blobs kept in IndexedDB (they turn into unreadable "?" images). Callers
// still get and give `thumb` as a Blob; the conversion happens here.
//
// Originals are kept apart from metadata so lists never load them, and they
// map one-to-one onto a cloud table + file bucket later. Deletes are soft
// (deletedAt) so a future sync can pass them on; the original bytes are
// removed right away to free space.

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
    return place;
  });
}

export function deletePlace(id) {
  return withDb(async (db) => {
    const t = now();
    const tx = db.transaction(['places', 'photos', 'photoData'], 'readwrite');
    const places = tx.objectStore('places');
    const photos = tx.objectStore('photos');
    const data = tx.objectStore('photoData');
    const pr = places.get(id);
    pr.onsuccess = () => { if (pr.result) places.put({ ...pr.result, deletedAt: t, updatedAt: t }); };
    const ph = photos.index('placeId').getAll(id);
    ph.onsuccess = () => ph.result.forEach((p) => {
      photos.put({ ...p, thumbData: null, deletedAt: t, updatedAt: t });
      data.delete(p.id);
    });
    await done(tx);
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

// meta: photo record without data; data: ArrayBuffer of the original file.
// Both are written in one transaction, so a photo is never half-saved.
export async function addPhoto(meta, data) {
  const t = now();
  const p = await toDb({ ...meta, id: meta.id || uuid(), createdAt: meta.createdAt || t, updatedAt: t, deletedAt: null });
  return withDb(async (db) => {
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photoData').put({ id: p.id, data, type: p.type || 'image/jpeg' });
    tx.objectStore('photos').put(p);
    await done(tx);
    return fromDb(p);
  });
}

// The original file as a Blob (or null if missing).
export function getOriginal(id) {
  return withDb(async (db) => {
    const r = await reqP(db.transaction('photoData').objectStore('photoData').get(id));
    return r ? new Blob([r.data], { type: r.type }) : null;
  });
}

export function deletePhoto(id) {
  return withDb(async (db) => {
    const t = now();
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    const photos = tx.objectStore('photos');
    const r = photos.get(id);
    r.onsuccess = () => { if (r.result) photos.put({ ...r.result, thumbData: null, deletedAt: t, updatedAt: t }); };
    tx.objectStore('photoData').delete(id);
    await done(tx);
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

// { data: ArrayBuffer, type } of an original, or null.
export function getPhotoData(id) {
  return withDb(async (db) => (await reqP(db.transaction('photoData').objectStore('photoData').get(id))) || null);
}

export function getPlaceRaw(id) {
  return withDb((db) => reqP(db.transaction('places').objectStore('places').get(id)));
}

export function getPhotoMeta(id) {
  return withDb(async (db) => fromDb(await reqP(db.transaction('photos').objectStore('photos').get(id))));
}

// Raw write of a photo record (timestamps as given) and, if given, its original.
export async function putPhoto(meta, data) {
  const rec = await toDb(meta);
  return withDb(async (db) => {
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photos').put(rec);
    if (data) tx.objectStore('photoData').put({ id: meta.id, data, type: meta.type || 'image/jpeg' });
    if (meta.deletedAt) tx.objectStore('photoData').delete(meta.id);
    await done(tx);
  });
}

export function hasPhotoData(id) {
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
    const rec = await getPhotoData(p.id);
    const bytes = rec?.data?.byteLength ?? 0;
    out.push({
      id: p.id,
      name: p.name,
      placeId: p.placeId,
      hasThumb: !!p.thumb,
      originalOk: bytes > 0 && (!p.size || bytes === p.size),
      bytes,
      size: p.size,
    });
  }
  return out;
}
