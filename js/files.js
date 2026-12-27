// Files on the phone, used by the installed app only: original photos, the
// offline map, a copy of the diary's records, the photo picker and the share
// sheet. In the browser `hasFiles` is false and everything stays in IndexedDB.
//
// The native side is the "DiaryFiles" plugin (iOS: ios/App/App/
// DiaryFilesPlugin.swift). This module is its only caller, so another platform
// only has to implement the same methods.
import { plugin } from './native.js';

const native = plugin('DiaryFiles');
export const hasFiles = !!native;

const PIECE = 1.5 * 1024 * 1024; // bytes per call when data has to cross over
const TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/tiff': 'tiff', 'image/x-adobe-dng': 'dng',
};

function base64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function fromBase64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const stagedName = (ext) => `${crypto.randomUUID()}.${ext}`;

/* ---------------- original photos ---------------- */

// File name of an original. Ids can come from a backup file, so check them.
export function photoFile(id, type) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(id)) throw new Error('bad photo id');
  return `${id}.${TYPES[type] || 'bin'}`;
}

let info = null; // the folder changes with app updates, so ask once per start
function phoneInfo() {
  info ??= native.info().catch((e) => { info = null; throw e; });
  return info;
}
async function photoUrl(file) {
  return window.Capacitor.convertFileSrc(`${(await phoneInfo()).photos}/${file}`);
}

// Adds a Blob to the end of a staged file; returns the new size.
export async function appendBlob(file, blob, offset = 0) {
  for (let o = 0; o < blob.size; o += PIECE) {
    const data = await base64(blob.slice(o, o + PIECE));
    await native.append({ file, data, offset: offset + o });
  }
  return offset + blob.size;
}

export const appendPhoto = (file, photo, offset) => native.appendPhoto({ file, photo, offset }).then((r) => r.size);

// Puts an original in place. source: ArrayBuffer, or a PickedPhoto, whose file
// is already on the phone and only gets moved, or a StagedFile, the same without
// the details.
export async function savePhotoFile(photo, source) {
  if (source instanceof PickedPhoto) {
    if (source.savedAs !== photo) { // a retried save finds it already moved
      await native.commit({ file: source.path, photo, size: source.size });
      source.savedAs = photo;
      source.removeShared();
    }
    return source.size;
  }
  if (source instanceof StagedFile) {
    try {
      await native.commit({ file: source.path, photo, size: source.size });
    } catch (e) {
      discard(source.path);
      throw e;
    }
    return source.size;
  }
  const blob = new Blob([source]);
  if (!blob.size) throw new Error('photo is empty');
  const file = stagedName('part');
  try {
    await appendBlob(file, blob);
    await native.commit({ file, photo, size: blob.size });
  } catch (e) {
    discard(file);
    throw e;
  }
  return blob.size;
}

export async function readPhotoFile(photo) {
  const res = await fetch(await photoUrl(photo));
  if (!res.ok) throw new Error(`cannot read ${photo}`);
  return res.arrayBuffer();
}

// Size in bytes, or -1 when the file isn't there.
export const photoFileSize = (photo) => native.stat({ photo }).then((r) => r.size);
export const photoChecksum = (photo) => native.checksum({ photo }); // { crc, size }
export const usedBytes = () => native.usage().then((r) => r.bytes); // photos + map
export const listPhotoFiles = () => native.list().then((r) => r.files);
export const removePhotoFile = (photo) => native.remove({ photo })
  .catch((e) => console.warn('cannot delete photo file', photo, e));
export const discard = (file) => native.discard({ file }).catch(() => {});

/* ---------------- photo picker ---------------- */

// An original picked from the phone's library: already copied to disk, with
// its date, position and preview read natively. Stands in for a File.
export class PickedPhoto {
  constructor(p) {
    this.path = p.file;
    this.name = p.name;
    this.type = p.type;
    this.size = p.size;
    this.width = p.width ?? null;
    this.height = p.height ?? null;
    this.dateTime = p.dateTime || null; // "YYYY:MM:DD HH:MM:SS", as in EXIF
    this.lat = p.lat ?? null;
    this.lon = p.lon ?? null;
    this.shared = p.shared || null; // id in the inbox of the share menu
    this.thumb = p.thumb ? new Blob([fromBase64(p.thumb)], { type: 'image/jpeg' }) : null;
  }

  // Not wanted: removes the app's copy, and the one waiting from the share menu.
  discard() { this.release(); this.removeShared(); }

  // Not saved now: a shared photo stays waiting and is offered again.
  release() { return discard(this.path); }

  removeShared() {
    if (!this.shared) return;
    native.removeShared({ id: this.shared }).catch((e) => console.warn('shared photo not removed', e));
    this.shared = null;
  }
}

// Opens the photo picker. Resolves to { photos, failed } once all are copied.
export const pickPhotos = (onProgress) => collect('pickPhotos', onProgress);

// Whole albums: the system picker has no "select all", so the app reads them
// itself, with the user's permission. albums() asks for it and resolves to
// { access: 'all' | 'limited' | 'denied', albums: [{ id, title, count }] }.
export const hasAlbums = async () => hasFiles && !!(await phoneInfo()).albums;
export const albums = () => native.albums();
export const importAlbum = (id, onProgress) => collect('importAlbum', onProgress, { id });
export const cancelAlbum = () => native.cancelAlbum(); // importAlbum then resolves with what it has
export const openPhoneSettings = () => native.openSettings();

// Photos sent from the share menu of another app: ids of those waiting, and
// all of them as PickedPhotos (same result as pickPhotos).
let warned = false;
export async function sharedIds() {
  const { available, ids } = await native.sharedIds();
  if (!available && !warned) {
    warned = true; // shows up in Settings > Diagnostics
    console.warn('share menu: the app group is missing in this build');
  }
  return ids || [];
}
export const takeShared = (onProgress) => collect('takeShared', onProgress);

function collect(method, onProgress, options = {}) {
  return new Promise((resolve, reject) => {
    const photos = [];
    native[method](options, (r, err) => {
      if (err) {
        photos.forEach((p) => p.release());
        reject(new Error(err.message || String(err)));
        return;
      }
      if (!r) return;
      if (r.done) { resolve({ photos, failed: r.failed || 0 }); return; }
      photos.push(new PickedPhoto(r));
      onProgress?.(r.index, r.total);
    });
  });
}

/* ---------------- copy of the records ---------------- */

export const writeDiary = (text) => native.writeDiary({ text });
export const readDiary = () => native.readDiary().then((r) => r.text || null);

/* ---------------- share sheet ---------------- */

export async function shareStaged(file) {
  const { completed } = await native.share({ file });
  return completed ? 'shared' : 'cancelled';
}

/* ---------------- restoring a backup ---------------- */

class StagedFile {
  constructor(path, size) { this.path = path; this.size = size; }

  drop() { discard(this.path); }
}

// A backup chosen in the Files app. It stays where it is (often iCloud Drive)
// and is read from there; open() waits until iCloud has downloaded it. Can be
// read like a File by zip.js.
export class BackupFile {
  constructor({ id, name }) { this.id = id; this.name = name; this.size = 0; }

  async open() { this.size = (await native.openBackup({ id: this.id })).size; }

  slice(start, end = this.size) { return { arrayBuffer: () => this.read(start, Math.min(end, this.size)) }; }

  // For the list of contents and previews; photos go through extract().
  async read(start, end) {
    if (end - start > 64 * 1024 * 1024) throw new Error('bad-zip');
    const out = new Uint8Array(Math.max(0, end - start));
    for (let o = 0; o < out.length;) {
      const { data } = await native.readBackup({ id: this.id, offset: start + o, length: Math.min(PIECE, out.length - o) });
      const bytes = fromBase64(data);
      if (!bytes.length) throw new Error('bad-zip'); // shorter than it says
      out.set(bytes, o);
      o += bytes.length;
    }
    return out.buffer;
  }

  // Copies a photo out of the backup without passing it through the web view.
  async extract(offset, { size, crc }) {
    const file = stagedName('part');
    try {
      const r = await native.extractBackup({ id: this.id, file, offset, length: size });
      if (r.size !== size) throw new Error('bad-zip');
      if (r.crc !== crc) throw new Error('crc');
    } catch (e) {
      discard(file);
      throw e;
    }
    return new StagedFile(file, size);
  }

  // Ends reading, or waiting for iCloud.
  close() { return native.closeBackup({ id: this.id }).catch(() => {}); }
}

// Opens the Files app to choose one or more backups; empty when cancelled.
export const pickBackups = () => native.pickBackup().then((r) => r.files.map((f) => new BackupFile(f)));

/* ---------------- offline map ---------------- */

export const mapSize = () => native.mapSize().then((r) => r.size);
export const mapTruncate = (size) => native.mapTruncate({ size });
export const mapDelete = () => native.mapDelete();
export const mapFetch = (url, offset, size) => native.mapFetch({ url, offset, size });
export const mapRead = (offset, length) => native.mapRead({ offset, length }).then((r) => fromBase64(r.data).buffer);
export async function mapAppend(data, offset) {
  const blob = new Blob([data]);
  for (let o = 0; o < blob.size; o += PIECE) {
    await native.mapAppend({ data: await base64(blob.slice(o, o + PIECE)), offset: offset + o });
  }
}
