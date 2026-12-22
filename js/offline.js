// Offline map of Czechia: an OpenStreetMap vector map (Protomaps, PMTiles)
// published next to the app in 8 MB pieces (offline/cz-000 ...). It is
// downloaded into its own IndexedDB database, separate from the diary, as
// ArrayBuffers (iOS Safari can lose Blobs kept in IndexedDB). In the installed
// app the pieces are joined into one file on the phone instead (files.js).
import { siteUrl } from './native.js';
import * as files from './files.js';

const { hasFiles } = files;

/* global pmtiles, protomapsL */

const DB_NAME = 'cestovnik-map';
const META_KEY = 'offmapMeta';

let dbPromise = null;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('chunks');
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putChunk(i, data) {
  const db = await open();
  const tx = db.transaction('chunks', 'readwrite');
  tx.objectStore('chunks').put(data, i);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
  });
}

async function getChunk(i) {
  const db = await open();
  return reqP(db.transaction('chunks').objectStore('chunks').get(i));
}

async function chunkKeys() {
  const db = await open();
  return reqP(db.transaction('chunks').objectStore('chunks').getAllKeys());
}

async function clearChunks() {
  const db = await open();
  const tx = db.transaction('chunks', 'readwrite');
  tx.objectStore('chunks').clear();
  await new Promise((resolve) => { tx.oncomplete = resolve; tx.onerror = resolve; });
}

/* ---------------- state ---------------- */

export function localMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY)) || null; } catch { return null; }
}
function setLocalMeta(m) {
  if (m) localStorage.setItem(META_KEY, JSON.stringify(m)); else localStorage.removeItem(META_KEY);
}
export function offlineReady() {
  return !!localMeta()?.complete;
}

// What the site offers right now (null when offline or not published yet).
export async function remoteMeta() {
  try {
    const res = await fetch(siteUrl('offline/map.json'), { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function status() {
  const meta = localMeta();
  const have = meta ? await pieces(meta) : 0;
  return { meta, have, remote: await remoteMeta() };
}

// How many pieces are on the phone.
async function pieces(meta) {
  if (!hasFiles || !meta.inFile) return (await chunkKeys()).length;
  const size = await files.mapSize();
  return size >= meta.size ? meta.chunks : Math.floor(size / meta.chunkSize);
}

const pieceSize = (meta, i) => Math.min(meta.chunkSize, meta.size - i * meta.chunkSize);

async function clearAll() {
  await clearChunks();
  if (hasFiles) await files.mapDelete();
}

/* ---------------- move to a file (installed app) ---------------- */

// Older versions kept the pieces in the database. Copies them into the file
// and frees them only when the whole map is there. Also notices a file that is
// gone (the map is not part of the iPhone's backup, so it is missing on a new
// phone). Returns true when the map layer has to be drawn again.
export async function moveMapToFile() {
  const meta = localMeta();
  if (!hasFiles || !meta || dl.running) return false;
  if (meta.inFile) {
    if (!meta.complete || await files.mapSize() === meta.size) return false;
    await files.mapDelete();
    setLocalMeta(null);
    return true;
  }
  dl.running = true;
  dl.cancel = false;
  try {
    if (!meta.complete) { // half a download: simply start over
      await clearAll();
      setLocalMeta(null);
      return false;
    }
    let size = await files.mapSize();
    const whole = size === meta.size || size % meta.chunkSize === 0;
    if (!whole || size > meta.size) { await files.mapDelete(); size = 0; }
    for (let i = Math.ceil(size / meta.chunkSize); i < meta.chunks; i++) {
      if (dl.cancel) return false;
      const data = await getChunk(i);
      if (data?.byteLength !== pieceSize(meta, i)) throw new Error('offline map piece missing');
      await files.mapAppend(data, i * meta.chunkSize);
    }
    if (await files.mapSize() !== meta.size) throw new Error('offline map is not complete');
    setLocalMeta({ ...meta, inFile: true });
    await clearChunks();
    return true;
  } finally {
    dl.running = false;
  }
}

/* ---------------- download ---------------- */

const dl = { running: false, cancel: false };
export function downloading() { return dl.running; }
export function cancelDownload() { dl.cancel = true; }

export async function download(onProgress) {
  if (dl.running) return 'running';
  const remote = await remoteMeta();
  if (!remote) throw new Error('not-available');
  let meta = localMeta();
  if (!meta || meta.version !== remote.version || meta.size !== remote.size) {
    await clearAll(); // new or changed map: start over
    meta = { ...remote, complete: false, ...(hasFiles ? { inFile: true } : {}) };
    setLocalMeta(meta);
  }
  navigator.storage?.persist?.().catch(() => {});
  dl.running = true;
  dl.cancel = false;
  try {
    if (meta.inFile) return await downloadToFile(meta, onProgress);
    const have = new Set(await chunkKeys());
    for (let i = 0; i < meta.chunks; i++) {
      if (dl.cancel) return 'paused';
      if (have.has(i)) continue; // resume where it stopped
      const res = await fetch(pieceUrl(meta, i), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      if (data.byteLength !== pieceSize(meta, i)) throw new Error('short-read');
      await putChunk(i, data);
      have.add(i);
      onProgress?.(have.size, meta.chunks);
    }
    meta.complete = true;
    setLocalMeta(meta);
    return 'done';
  } finally {
    dl.running = false;
  }
}

const pieceUrl = (meta, i) => siteUrl(meta.file.replace('{n}', String(i).padStart(3, '0')));

// Each piece goes straight from the network to the end of the file.
async function downloadToFile(meta, onProgress) {
  const n = await pieces(meta);
  const size = await files.mapSize();
  // a piece was cut off while being written: drop just that one
  if (n < meta.chunks && size !== n * meta.chunkSize) await files.mapTruncate(n * meta.chunkSize);
  for (let i = n; i < meta.chunks; i++) {
    if (dl.cancel) return 'paused';
    await files.mapFetch(pieceUrl(meta, i), i * meta.chunkSize, pieceSize(meta, i));
    onProgress?.(i + 1, meta.chunks);
  }
  if (await files.mapSize() !== meta.size) throw new Error('short-read');
  setLocalMeta({ ...meta, complete: true });
  return 'done';
}

export async function deleteOfflineMap() {
  dl.cancel = true;
  await clearAll();
  setLocalMeta(null);
}

/* ---------------- map layer ---------------- */

// pmtiles Source that reads byte ranges from the stored pieces.
export class ChunkSource {
  constructor(meta) {
    this.meta = meta;
    this.cache = new Map(); // a few pieces in memory (LRU)
  }

  getKey() { return `cz-offline-${this.meta.version}`; }

  async chunk(i) {
    if (this.cache.has(i)) {
      const v = this.cache.get(i);
      this.cache.delete(i);
      this.cache.set(i, v);
      return v;
    }
    const data = await getChunk(i);
    if (!data) throw new Error('offline map piece missing');
    this.cache.set(i, data);
    if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value); // ~48 MB max
    return data;
  }

  async getBytes(offset, length) {
    const size = this.meta.chunkSize;
    const out = new Uint8Array(length);
    let pos = 0;
    while (pos < length) {
      const abs = offset + pos;
      const i = Math.floor(abs / size);
      if (i >= this.meta.chunks) break;
      const within = abs - i * size;
      const buf = await this.chunk(i);
      const take = Math.min(buf.byteLength - within, length - pos);
      if (take <= 0) break;
      out.set(new Uint8Array(buf, within, take), pos);
      pos += take;
    }
    return { data: out.buffer };
  }
}

// pmtiles Source that reads byte ranges from the file on the phone.
class FileSource {
  constructor(meta) { this.meta = meta; }

  getKey() { return `cz-offline-${this.meta.version}`; }

  async getBytes(offset, length) { return { data: await files.mapRead(offset, length) }; }
}

export function offlineLayer(lang) {
  const meta = localMeta();
  if (!meta?.complete || typeof protomapsL === 'undefined' || typeof pmtiles === 'undefined') return null;
  return protomapsL.leafletLayer({
    url: new pmtiles.PMTiles(meta.inFile ? new FileSource(meta) : new ChunkSource(meta)),
    maxZoom: 19,
    maxDataZoom: meta.maxZoom || 13,
    flavor: 'light',
    lang: lang === 'cs' ? 'cs' : 'en',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a>',
  });
}
