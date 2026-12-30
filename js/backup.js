// Backup to .zip files and restore from them.
//
// The installed app writes straight to disk and makes one zip, whatever its
// size. In the browser a backup is one or more parts (each at most PART_LIMIT of
// photos), so a phone never has to hold gigabytes in memory; the app does the
// same only when the phone has no room for one file. Every part is a complete,
// importable unit:
//   manifest.json  { format, version, exportedAt, part, parts, places[], photos[] }
//   photos/<id>.<ext>  original files, byte for byte
//   thumbs/<id>.jpg    small previews
// places[] holds every place (deleted ones too, so deletes carry over);
// photos[] holds the metadata of the photos inside this part;
// categories holds the user's own categories (older versions ignore it).
import * as store from './store.js';
import { ZipWriter, readZipIndex, readZipEntry, entryStart, crc32 } from './zip.js';
import * as files from './files.js';
import { isNative } from './native.js';
import { catsForBackup, restoreCats } from './categories.js';

const FORMAT = 'cestovnik-backup';
const VERSION = 1;
const PART_LIMIT = (files.hasFiles ? 1000 : 100) * 1024 * 1024;
const UNKNOWN_SIZE = 6 * 1024 * 1024; // estimate for photos without a recorded size

function ext(type, name) {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name || '');
  if (m) return m[1].toLowerCase();
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp' }[type] || 'bin';
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Splits photos into parts by size. Deleted photos (no file) go in part 1.
function planParts(photos, limit) {
  const live = photos.filter((p) => !p.deletedAt);
  const dead = photos.filter((p) => p.deletedAt);
  const parts = [[...dead]];
  let size = 0;
  for (const ph of live) {
    const s = ph.size || UNKNOWN_SIZE;
    if (size > 0 && size + s > limit) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(ph);
    size += s;
  }
  return parts;
}

// Collects a part in memory (browser).
class MemoryPart {
  constructor(name) { this.name = name; this.zip = new ZipWriter(); }

  async addPhoto(path, id, size) {
    const bytes = (await store.getPhotoData(id))?.data;
    if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength || (size && bytes.byteLength !== size)) return false;
    this.zip.add(path, bytes);
    return true;
  }

  async add(path, bytes) { this.zip.add(path, bytes); }

  async finish() { return new File([this.zip.finish()], this.name, { type: 'application/zip' }); }

  async abort() { /* nothing on disk */ }
}

// Writes a part to a file on the phone (installed app). Photos are copied
// natively and never pass through the web view.
class FilePart {
  constructor(name) { this.name = name; this.size = 0; this.zip = new ZipWriter(); }

  async write(blob) { this.size = await files.appendBlob(this.name, blob, this.size); }

  async addPhoto(path, id, size) {
    const rec = await store.getPhotoData(id);
    if (rec?.data) { // not moved to a file yet
      if (!rec.data.byteLength || (size && rec.data.byteLength !== size)) return false;
      await this.add(path, rec.data);
      return true;
    }
    if (!rec?.file || !(await store.originalSize(id))) return false;
    const sum = await files.photoChecksum(rec.file);
    if (!sum.size || (size && sum.size !== size)) return false;
    await this.write(this.zip.entry(path, sum.size, sum.crc));
    const end = await files.appendPhoto(this.name, rec.file, this.size);
    if (end !== this.size + sum.size) throw new Error('photo changed during the backup');
    this.size = end;
    return true;
  }

  async add(path, data) {
    const bytes = new Uint8Array(data);
    await this.write(new Blob([this.zip.entry(path, bytes.length, crc32(bytes)), bytes]));
  }

  // Looks like a File to the caller; `staged` marks it for shareFile.
  async finish() {
    await this.write(this.zip.end());
    return { name: this.name, size: this.size, staged: true };
  }

  async abort() { await files.discard(this.name); }
}

let building = Promise.resolve();

// A finished part is not needed any more.
export function dropPart(file) {
  if (file?.staged) files.discard(file.name);
}

// Returns { parts, photoCount, bytes, build(i) -> Promise<File> }. split: in
// parts also in the installed app.
export async function prepareBackup({ split = false } = {}) {
  const { places, photos } = await store.everything();
  const plan = planParts(photos, files.hasFiles && !split ? Infinity : PART_LIMIT);
  const exportedAt = new Date().toISOString();
  const day = stamp(new Date());
  const placesJson = places;
  return {
    parts: plan.length,
    placeCount: places.filter((p) => !p.deletedAt).length,
    photoCount: photos.filter((p) => !p.deletedAt).length,
    bytes: photos.filter((p) => !p.deletedAt).reduce((s, p) => s + (p.size || 0), 0),
    exportedAt,
    failed: [],
    cancelled: false, // set to stop a build
    // Builds part i. Photos whose original can't be read completely are left
    // out and listed in this.failed, so the backup is never reported as
    // complete when it isn't.
    async build(i, onProgress) {
      const suffix = plan.length > 1 ? `-${i + 1}z${plan.length}` : '';
      const name = `cestovnik-zaloha-${day}${suffix}.zip`;
      // a build left running when its sheet was closed must end first: both
      // would write to the same file
      const before = building;
      const job = (async () => {
        await before;
        const out = files.hasFiles ? new FilePart(name) : new MemoryPart(name);
        try {
          return await this.fill(out, i, onProgress);
        } catch (e) {
          await out.abort();
          throw e;
        }
      })();
      building = job.catch(() => {});
      return job;
    },
    async fill(out, i, onProgress) {
      const list = [];
      const group = plan[i];
      let n = 0;
      for (const planned of group) {
        if (this.cancelled) throw new Error('cancelled');
        // re-read: the photo may have changed or been deleted since planning
        const ph = (await store.getPhotoMeta(planned.id)) || planned;
        const { thumb, ...meta } = ph;
        if (!ph.deletedAt) {
          meta.file = `photos/${ph.id}.${ext(ph.type, ph.name)}`;
          if (!(await out.addPhoto(meta.file, ph.id, ph.size))) {
            this.failed.push(ph.name || ph.id);
            onProgress?.(++n, group.length);
            continue;
          }
          if (thumb) {
            meta.thumbFile = `thumbs/${ph.id}.jpg`;
            await out.add(meta.thumbFile, await thumb.arrayBuffer());
          }
        }
        list.push(meta);
        onProgress?.(++n, group.length);
      }
      await out.add('manifest.json', new TextEncoder().encode(JSON.stringify({
        format: FORMAT,
        version: VERSION,
        exportedAt,
        part: i + 1,
        parts: plan.length,
        places: placesJson,
        categories: catsForBackup(placesJson),
        photos: list,
      }, null, 1)));
      return out.finish();
    },
  };
}

const newer = (incoming, local) => !local || (incoming.updatedAt || '') > (local.updatedAt || '');

function readError(e) {
  return { 'not-a-zip': 'not-a-backup', 'bad-zip': 'damaged', crc: 'damaged', 'compressed-zip': 'recompressed' }[e.message] || e.message;
}

// Parts restored without a problem, so that the others can follow later, also
// after a restart: { exportedAt: [part numbers] }.
const PARTS_KEY = 'restoredParts';
function restoredParts() {
  try { return JSON.parse(localStorage.getItem(PARTS_KEY)) || {}; } catch { return {}; }
}

// Restores from one or more backup files (File, or files.BackupFile in the
// installed app). Never deletes anything that the backup doesn't know about;
// newer records win. onWait(name) is called before a file that iCloud may still
// have to download.
export async function restoreBackup(chosen, onProgress, onWait) {
  const result = { places: 0, photos: 0, skipped: 0, errors: [], missingParts: [] };
  const seenParts = new Map(); // exportedAt -> { parts, seen:Set, clean:Set }
  for (const file of chosen) {
    const before = result.errors.length;
    if (file.open) {
      onWait?.(file.name);
      try {
        await file.open();
      } catch (e) {
        console.warn('backup file not available', e);
        result.errors.push(`${file.name}: unavailable`);
        continue;
      }
    }
    let entries;
    let manifest;
    try {
      entries = await readZipIndex(file);
      const m = entries.get('manifest.json');
      if (!m) throw new Error('not-a-backup');
      manifest = JSON.parse(new TextDecoder().decode(await readZipEntry(file, m)));
      if (manifest.format !== FORMAT) throw new Error('not-a-backup');
      if (manifest.version > VERSION) throw new Error('newer-version');
    } catch (e) {
      result.errors.push(`${file.name}: ${readError(e)}`);
      continue;
    }
    const set = seenParts.get(manifest.exportedAt) || { parts: Math.min(manifest.parts || 1, 1000), seen: new Set(), clean: new Set() };
    set.seen.add(manifest.part || 1);
    seenParts.set(manifest.exportedAt, set);

    restoreCats(manifest.categories);
    store.changed();
    for (const p of manifest.places || []) {
      const local = await store.getPlaceRaw(p.id);
      if (newer(p, local)) { await store.putPlace(p); result.places++; }
    }

    let n = 0;
    for (const meta of manifest.photos || []) {
      onProgress?.(++n, manifest.photos.length, file.name);
      let data = null;
      try {
        const local = await store.getPhotoMeta(meta.id);
        const isNewer = newer(meta, local);
        // a photo the phone still has (not deleted there) but whose original
        // is missing: refill the bytes, keep the phone's newer metadata
        const missingData = local && !local.deletedAt && !meta.deletedAt
          && !(await store.hasPhotoData(meta.id));
        if (!isNewer && !missingData) { result.skipped++; continue; }
        const { file: path, thumbFile, ...rec } = meta;
        let thumb = null;
        if (!meta.deletedAt) {
          const entry = entries.get(path);
          if (!entry) throw new Error(`missing ${path}`);
          data = file.extract
            ? await file.extract(await entryStart(file, entry), entry)
            : await readZipEntry(file, entry);
          const te = thumbFile && entries.get(thumbFile);
          if (te) thumb = new Blob([await readZipEntry(file, te)], { type: 'image/jpeg' });
        }
        const target = isNewer ? { ...rec, deletedAt: rec.deletedAt || null } : local;
        await store.putPhoto({ ...target, thumb: thumb || target.thumb || null }, data);
        result.photos++;
      } catch (e) {
        data?.drop?.(); // extracted, but not saved
        result.errors.push(`${file.name}: ${readError(e)}`);
      }
    }
    if (result.errors.length === before) set.clean.add(manifest.part || 1);
  }
  await store.followMerged();
  const known = restoredParts();
  for (const [at, { parts, seen, clean }] of seenParts) {
    const done = new Set([...(Array.isArray(known[at]) ? known[at] : []), ...clean]);
    for (let i = 1; i <= parts; i++) if (!seen.has(i) && !done.has(i)) result.missingParts.push(`${i}/${parts}`);
    if (parts > 1 && done.size) known[at] = [...done];
  }
  localStorage.setItem(PARTS_KEY, JSON.stringify(known));
  return result;
}

/* ---------------- sharing / saving a file ---------------- */

// Must be called from a tap (iOS requires a user gesture for the share sheet).
export async function shareFile(file) {
  if (file.staged) {
    try {
      return await files.shareStaged(file.name);
    } catch (e) {
      console.error('share sheet failed', e);
      return 'failed';
    }
  }
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
      return 'failed';
    }
  }
  if (isNative) return 'failed'; // downloads don't work in an app's web view
  // no share sheet (desktop browsers): download the file
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}

/* ---------------- reminder bookkeeping ---------------- */

export function lastBackup() {
  return localStorage.getItem('lastBackup');
}

export function markBackedUp(iso) {
  localStorage.setItem('lastBackup', iso);
}

// True when something changed since the last backup and it is older than `days`.
export async function backupOverdue(days = 7) {
  const last = lastBackup();
  const { latest, first } = await store.changeTimes();
  if (!latest) return false;
  if (!last) {
    // never backed up: remind once the first memories are a day old
    return !!first && Date.now() - Date.parse(first) > 86400000;
  }
  return latest > last && (Date.now() - Date.parse(last)) > days * 86400000;
}
