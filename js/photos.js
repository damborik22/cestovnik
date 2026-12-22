// Photo import: keeps the original file untouched, makes a small thumbnail
// for lists and pins, and reads the date and GPS position from EXIF.

import { uuid } from './store.js';
import { hasFiles, pickPhotos, PickedPhoto } from './files.js';

const THUMB_PX = 480;

/* ---------------- EXIF (JPEG only, just what we need) ---------------- */

function readExif(buf) {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) { // "Exif"
      return parseTiff(v, off + 10);
    }
    if ((marker & 0xFF00) !== 0xFF00) break;
    off += 2 + len;
  }
  return null;
}

function parseTiff(v, start) {
  const little = v.getUint16(start) === 0x4949;
  const u16 = (o) => v.getUint16(start + o, little);
  const u32 = (o) => v.getUint32(start + o, little);

  function readIfd(o) {
    const tags = {};
    if (start + o + 2 > v.byteLength) return tags;
    const n = u16(o);
    for (let i = 0; i < n; i++) {
      const e = o + 2 + i * 12;
      if (start + e + 12 > v.byteLength) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const count = u32(e + 4);
      const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const size = (sizes[type] || 1) * count;
      const vo = size > 4 ? u32(e + 8) : e + 8;
      tags[tag] = { type, count, vo };
    }
    return tags;
  }

  const str = (t) => {
    let s = '';
    for (let i = 0; i < t.count - 1; i++) s += String.fromCharCode(v.getUint8(start + t.vo + i));
    return s;
  };
  const rationals = (t) => {
    const out = [];
    for (let i = 0; i < t.count; i++) {
      const num = u32(t.vo + i * 8);
      const den = u32(t.vo + i * 8 + 4);
      out.push(den ? num / den : 0);
    }
    return out;
  };

  try {
    const ifd0 = readIfd(u32(4));
    const res = {};
    if (ifd0[0x8769]) {
      const exif = readIfd(u32(ifd0[0x8769].vo));
      const dt = exif[0x9003] || exif[0x9004]; // DateTimeOriginal, DateTimeDigitized
      if (dt) res.dateTime = str(dt);
    }
    if (!res.dateTime && ifd0[0x0132]) res.dateTime = str(ifd0[0x0132]);
    if (ifd0[0x8825]) {
      const gps = readIfd(u32(ifd0[0x8825].vo));
      if (gps[2] && gps[4]) {
        const [la1, la2, la3] = rationals(gps[2]);
        const [lo1, lo2, lo3] = rationals(gps[4]);
        let lat = la1 + la2 / 60 + la3 / 3600;
        let lon = lo1 + lo2 / 60 + lo3 / 3600;
        if (gps[1] && String.fromCharCode(v.getUint8(start + gps[1].vo)) === 'S') lat = -lat;
        if (gps[3] && String.fromCharCode(v.getUint8(start + gps[3].vo)) === 'W') lon = -lon;
        if (lat || lon) { res.lat = lat; res.lon = lon; }
      }
    }
    return res;
  } catch {
    return null;
  }
}

// "2024:07:14 15:32:10" -> "2024-07-14T15:32:10" (local time, no zone)
function exifDateToIso(s) {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
}

/* ---------------- thumbnail ---------------- */

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Cannot read image')); };
    img.src = url;
  });
}

export async function makeThumb(blob) {
  // the browser applies the EXIF rotation when decoding
  let img = await loadImage(blob);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, THUMB_PX / Math.max(w, h));
  let canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  img.src = '';
  img = null; // let iOS free the full-size bitmap early
  const thumb = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  canvas.width = canvas.height = 0;
  canvas = null;
  return { thumb, width: w, height: h };
}

/* ---------------- public ---------------- */

// Lets the user choose photos: the native picker in the installed app (still
// image only, never the video of a Live Photo), the file input in the browser.
// onPicked gets an array of File or PickedPhoto.
export function initPhotoInput(input, { onPicked, onProgress, onFailed }) {
  input.addEventListener('change', () => {
    const list = [...input.files];
    input.value = '';
    onPicked(list);
  });
  if (!hasFiles) return;
  let open = false;
  input.addEventListener('click', async (e) => {
    e.preventDefault(); // keep the web view's own chooser closed
    if (open) return;
    open = true;
    try {
      const { photos, failed } = await pickPhotos(onProgress);
      if (photos.length || failed) onProgress?.(0, 0);
      if (photos.length) await onPicked(photos);
      if (failed) onFailed?.(failed);
    } catch (err) {
      console.error('photo picker failed', err);
      onProgress?.(0, 0);
    } finally {
      open = false;
    }
  });
}

// What store.addPhoto needs to save this original.
export async function originalSource(file) {
  if (file instanceof PickedPhoto) return file; // already on disk
  const data = await file.arrayBuffer();
  if (!data.byteLength || (file.size && data.byteLength !== file.size)) throw new Error('short read');
  return data;
}

// Small preview of a File or PickedPhoto (null if it can't be made).
export async function previewOf(file) {
  return file instanceof PickedPhoto ? file.thumb : (await makeThumb(file)).thumb;
}

// Date and position only (fast: reads just the start of the file).
export async function readPhotoInfo(file) {
  if (file instanceof PickedPhoto) return { takenAt: exifDateToIso(file.dateTime), lat: file.lat, lon: file.lon };
  let exif = null;
  try { exif = readExif(await file.slice(0, 256 * 1024).arrayBuffer()); } catch { /* no EXIF */ }
  return { takenAt: exifDateToIso(exif?.dateTime), lat: exif?.lat ?? null, lon: exif?.lon ?? null };
}

// Returns { meta, file }: meta is the photo record for store.addPhoto (with its
// id already set, so a retried save can't duplicate it), file is the original.
// The original is read into memory only when it is saved.
export async function importPhoto(file) {
  const info = await readPhotoInfo(file);
  let { thumb = null, width = null, height = null } = file;
  if (!thumb) {
    try {
      if (file instanceof PickedPhoto) throw new Error('no preview from the phone');
      ({ thumb, width, height } = await makeThumb(file));
    } catch (e) {
      // keep the original even if we can't make a preview
      console.warn('thumbnail failed', file.name, e);
    }
  }
  return {
    file,
    meta: {
      id: uuid(),
      thumb: thumb || null,
      name: file.name || 'photo.jpg',
      type: file.type || 'image/jpeg',
      size: file.size,
      width,
      height,
      // EXIF only: on iOS the file date is usually the moment you picked it
      ...info,
    },
  };
}
