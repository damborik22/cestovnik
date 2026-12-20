// All storage goes through this module (IndexedDB on the phone).
// Swapping to local + cloud sync later should only touch this file.
//
// places:     { id, name, lat, lon, status: 'visited'|'wish', date, notes,
//               municipality, region, country, countryCode, coverPhotoId,
//               createdAt, updatedAt, deletedAt }
// photos:     { id, placeId, thumb (small JPEG Blob or null), name, type, size,
//               width, height, takenAt, lat, lon, createdAt, updatedAt, deletedAt }
// photoData:  { id, data (ArrayBuffer of the ORIGINAL file, untouched), type }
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
    }).then(async (db) => { await migrateV1(db); return db; });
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
    const data = await p.blob.arrayBuffer();
    const { blob, ...meta } = p;
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photoData').put({ id: p.id, data, type: blob.type || p.type || 'image/jpeg' });
    tx.objectStore('photos').put({ ...meta, updatedAt: meta.updatedAt || meta.createdAt });
    await done(tx);
  }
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
      photos.put({ ...p, thumb: null, deletedAt: t, updatedAt: t });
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
    return list.filter(live).sort(byTaken);
  });
}

export function allPhotos() {
  return withDb(async (db) => (await reqP(db.transaction('photos').objectStore('photos').getAll())).filter(live));
}

// placeId -> { thumb, count } using the place's cover photo, else its earliest photo.
export async function photoSummary(places) {
  const photos = await allPhotos();
  const cover = new Map(places.map((p) => [p.id, p.coverPhotoId]));
  const out = new Map();
  for (const ph of photos.sort(byTaken)) {
    const cur = out.get(ph.placeId);
    if (!cur) {
      out.set(ph.placeId, { thumb: ph.thumb, count: 1, isCover: cover.get(ph.placeId) === ph.id });
    } else {
      cur.count += 1;
      if (!cur.isCover && cover.get(ph.placeId) === ph.id) { cur.thumb = ph.thumb; cur.isCover = true; }
    }
  }
  return out;
}

// meta: photo record without data; data: ArrayBuffer of the original file.
// Both are written in one transaction, so a photo is never half-saved.
export function addPhoto(meta, data) {
  return withDb(async (db) => {
    const t = now();
    const p = { ...meta, id: meta.id || uuid(), createdAt: meta.createdAt || t, updatedAt: t, deletedAt: null };
    const tx = db.transaction(['photos', 'photoData'], 'readwrite');
    tx.objectStore('photoData').put({ id: p.id, data, type: p.type || 'image/jpeg' });
    tx.objectStore('photos').put(p);
    await done(tx);
    return p;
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
    r.onsuccess = () => { if (r.result) photos.put({ ...r.result, thumb: null, deletedAt: t, updatedAt: t }); };
    tx.objectStore('photoData').delete(id);
    await done(tx);
  });
}
