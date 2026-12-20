// Photo import: keeps the original file untouched, makes a small thumbnail
// for lists and pins, and reads the date and GPS position from EXIF.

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

async function makeThumb(blob) {
  // the browser applies the EXIF rotation when decoding
  const img = await loadImage(blob);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, THUMB_PX / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  const thumb = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  canvas.width = canvas.height = 0; // free memory early on iOS
  return { thumb, width: w, height: h };
}

/* ---------------- public ---------------- */

// Returns a photo record (without id/placeId) ready for store.addPhoto.
export async function importPhoto(file) {
  let meta = null;
  try {
    // EXIF sits at the start of the file; 256 kB is plenty
    meta = readExif(await file.slice(0, 256 * 1024).arrayBuffer());
  } catch { /* no EXIF */ }
  const { thumb, width, height } = await makeThumb(file);
  return {
    blob: file, // the original, never resized or recompressed
    thumb,
    name: file.name || 'photo.jpg',
    type: file.type || 'image/jpeg',
    size: file.size,
    width,
    height,
    takenAt: exifDateToIso(meta?.dateTime)
      || (file.lastModified ? new Date(file.lastModified).toISOString() : null),
    lat: meta?.lat ?? null,
    lon: meta?.lon ?? null,
  };
}
