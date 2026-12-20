// All storage goes through this module (IndexedDB on the phone).
// Swapping to local + cloud sync later should only touch this file.
//
// places: { id, name, lat, lon, status: 'visited'|'wish', date, notes,
//           municipality, region, country, countryCode, createdAt, updatedAt }
// photos: { id, placeId, blob (original file, untouched), thumb (small JPEG),
//           name, type, size, width, height, takenAt, lat, lon, createdAt }

const DB_NAME = 'cestovnik';
const DB_VERSION = 1;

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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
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

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/* ---------------- places ---------------- */

export async function allPlaces() {
  const db = await open();
  return reqP(db.transaction('places').objectStore('places').getAll());
}

export async function getPlace(id) {
  const db = await open();
  return reqP(db.transaction('places').objectStore('places').get(id));
}

export async function savePlace(place) {
  const db = await open();
  const now = new Date().toISOString();
  const p = { ...place, id: place.id || uuid(), createdAt: place.createdAt || now, updatedAt: now };
  const tx = db.transaction('places', 'readwrite');
  tx.objectStore('places').put(p);
  await done(tx);
  return p;
}

export async function deletePlace(id) {
  const db = await open();
  const tx = db.transaction(['places', 'photos'], 'readwrite');
  tx.objectStore('places').delete(id);
  const idx = tx.objectStore('photos').index('placeId');
  const req = idx.getAllKeys(id);
  req.onsuccess = () => req.result.forEach((k) => tx.objectStore('photos').delete(k));
  await done(tx);
}

/* ---------------- photos ---------------- */

export async function photosFor(placeId) {
  const db = await open();
  const list = await reqP(db.transaction('photos').objectStore('photos').index('placeId').getAll(placeId));
  return list.sort((a, b) => (a.takenAt || a.createdAt).localeCompare(b.takenAt || b.createdAt));
}

// Thumbnails only (no originals), for lists and pins: cheap to read.
export async function firstThumbs() {
  const db = await open();
  const out = new Map();
  const store = db.transaction('photos').objectStore('photos');
  await new Promise((resolve, reject) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) { resolve(); return; }
      const v = c.value;
      if (!out.has(v.placeId)) out.set(v.placeId, v.thumb);
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
  return out;
}

export async function photoCounts() {
  const db = await open();
  const counts = new Map();
  const idx = db.transaction('photos').objectStore('photos').index('placeId');
  await new Promise((resolve, reject) => {
    const req = idx.openKeyCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) { resolve(); return; }
      counts.set(c.key, (counts.get(c.key) || 0) + 1);
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
  return counts;
}

export async function addPhoto(photo) {
  const db = await open();
  const p = { ...photo, id: photo.id || uuid(), createdAt: photo.createdAt || new Date().toISOString() };
  const tx = db.transaction('photos', 'readwrite');
  tx.objectStore('photos').put(p);
  await done(tx);
  return p;
}

export async function deletePhoto(id) {
  const db = await open();
  const tx = db.transaction('photos', 'readwrite');
  tx.objectStore('photos').delete(id);
  await done(tx);
}
