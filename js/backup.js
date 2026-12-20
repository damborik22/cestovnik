// Backup to .zip files and restore from them.
//
// A backup is one or more zip parts (each at most PART_LIMIT of photos) so a
// phone never has to hold gigabytes in memory. Every part is a complete,
// importable unit:
//   manifest.json  { format, version, exportedAt, part, parts, places[], photos[] }
//   photos/<id>.<ext>  original files, byte for byte
//   thumbs/<id>.jpg    small previews
// places[] holds every place (deleted ones too, so deletes carry over);
// photos[] holds the metadata of the photos inside this part.
import * as store from './store.js';
import { ZipWriter, readZipIndex, readZipEntry } from './zip.js';

const FORMAT = 'cestovnik-backup';
const VERSION = 1;
const PART_LIMIT = 100 * 1024 * 1024;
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
function planParts(photos) {
  const live = photos.filter((p) => !p.deletedAt);
  const dead = photos.filter((p) => p.deletedAt);
  const parts = [[...dead]];
  let size = 0;
  for (const ph of live) {
    const s = ph.size || UNKNOWN_SIZE;
    if (size > 0 && size + s > PART_LIMIT) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(ph);
    size += s;
  }
  return parts;
}

// Returns { parts, photoCount, bytes, next(i) -> Promise<File> }.
export async function prepareBackup() {
  const { places, photos } = await store.everything();
  const plan = planParts(photos);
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
    // Builds part i. Photos whose original can't be read completely are left
    // out and listed in this.failed, so the backup is never reported as
    // complete when it isn't.
    async build(i, onProgress) {
      const zip = new ZipWriter();
      const list = [];
      const group = plan[i];
      let n = 0;
      for (const planned of group) {
        // re-read: the photo may have changed or been deleted since planning
        const ph = (await store.getPhotoMeta(planned.id)) || planned;
        const { thumb, ...meta } = ph;
        if (!ph.deletedAt) {
          const rec = await store.getPhotoData(ph.id);
          let bytes = rec?.data;
          if (bytes instanceof Blob) bytes = await bytes.arrayBuffer();
          const ok = bytes instanceof ArrayBuffer && bytes.byteLength > 0
            && (!ph.size || bytes.byteLength === ph.size);
          if (!ok) {
            this.failed.push(ph.name || ph.id);
            onProgress?.(++n, group.length);
            continue;
          }
          meta.file = `photos/${ph.id}.${ext(ph.type, ph.name)}`;
          zip.add(meta.file, bytes);
          if (thumb) {
            meta.thumbFile = `thumbs/${ph.id}.jpg`;
            zip.add(meta.thumbFile, await thumb.arrayBuffer());
          }
        }
        list.push(meta);
        onProgress?.(++n, group.length);
      }
      zip.addText('manifest.json', JSON.stringify({
        format: FORMAT,
        version: VERSION,
        exportedAt,
        part: i + 1,
        parts: plan.length,
        places: placesJson,
        photos: list,
      }, null, 1));
      const suffix = plan.length > 1 ? `-${i + 1}z${plan.length}` : '';
      return new File([zip.finish()], `cestovnik-zaloha-${day}${suffix}.zip`, { type: 'application/zip' });
    },
  };
}

const newer = (incoming, local) => !local || (incoming.updatedAt || '') > (local.updatedAt || '');

function readError(e) {
  return { 'not-a-zip': 'not-a-backup', 'bad-zip': 'damaged', crc: 'damaged', 'compressed-zip': 'recompressed' }[e.message] || e.message;
}

// Restores from one or more backup files. Never deletes anything that the
// backup doesn't know about; newer records win.
export async function restoreBackup(files, onProgress) {
  const result = { places: 0, photos: 0, skipped: 0, errors: [], missingParts: [] };
  const seenParts = new Map(); // exportedAt -> { parts, seen:Set }
  for (const file of files) {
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
    const set = seenParts.get(manifest.exportedAt) || { parts: manifest.parts || 1, seen: new Set() };
    set.seen.add(manifest.part || 1);
    seenParts.set(manifest.exportedAt, set);

    for (const p of manifest.places || []) {
      const local = await store.getPlaceRaw(p.id);
      if (newer(p, local)) { await store.putPlace(p); result.places++; }
    }

    let n = 0;
    for (const meta of manifest.photos || []) {
      onProgress?.(++n, manifest.photos.length, file.name);
      try {
        const local = await store.getPhotoMeta(meta.id);
        const isNewer = newer(meta, local);
        // a photo the phone still has (not deleted there) but whose original
        // is missing: refill the bytes, keep the phone's newer metadata
        const missingData = local && !local.deletedAt && !meta.deletedAt
          && !(await store.hasPhotoData(meta.id));
        if (!isNewer && !missingData) { result.skipped++; continue; }
        const { file: path, thumbFile, ...rec } = meta;
        let data = null;
        let thumb = null;
        if (!meta.deletedAt) {
          const entry = entries.get(path);
          if (!entry) throw new Error(`missing ${path}`);
          data = await readZipEntry(file, entry);
          const te = thumbFile && entries.get(thumbFile);
          if (te) thumb = new Blob([await readZipEntry(file, te)], { type: 'image/jpeg' });
        }
        const target = isNewer ? { ...rec, deletedAt: rec.deletedAt || null } : local;
        await store.putPhoto({ ...target, thumb: thumb || target.thumb || null }, data);
        result.photos++;
      } catch (e) {
        result.errors.push(`${file.name}: ${readError(e)}`);
      }
    }
  }
  for (const { parts, seen } of seenParts.values()) {
    for (let i = 1; i <= parts; i++) if (!seen.has(i)) result.missingParts.push(`${i}/${parts}`);
  }
  return result;
}

/* ---------------- sharing / saving a file ---------------- */

// Must be called from a tap (iOS requires a user gesture for the share sheet).
export async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
      return 'failed';
    }
  }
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
