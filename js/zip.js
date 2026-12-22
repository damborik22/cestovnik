// Minimal ZIP writer and reader, "stored" (no compression) only.
// Photos are already compressed, so storing is as small as deflating and far
// cheaper on a phone. Files over 4 GB (ZIP64) are not supported.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// Builds a zip as a Blob from parts, so it never needs one big buffer.
export class ZipWriter {
  constructor() {
    this.parts = [];
    this.central = [];
    this.offset = 0;
    this.pending = 0;
    this.when = dosDateTime(new Date());
  }

  // data: Uint8Array or ArrayBuffer
  add(name, data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.parts.push(this.entry(name, bytes.length, crc32(bytes)), bytes);
    this.pending += bytes.length;
    // hand finished data to a Blob every ~16 MB, so the JS heap doesn't hold
    // a whole part twice
    if (this.pending > 16 * 1024 * 1024) {
      this.parts = [new Blob(this.parts)];
      this.pending = 0;
    }
  }

  // Registers an entry and returns the bytes that go in front of its data.
  // Used directly when the data itself is written somewhere else.
  entry(name, length, crc) {
    if (this.offset + length > 0xFFFFFFFF - 64 * 1024 * 1024) throw new Error('zip-too-big');
    const nameBytes = enc.encode(name);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034B50, true);
    head.setUint16(4, 20, true);         // version needed
    head.setUint16(6, 0x0800, true);     // UTF-8 names
    head.setUint16(8, 0, true);          // stored
    head.setUint16(10, this.when.time, true);
    head.setUint16(12, this.when.date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, length, true);
    head.setUint32(22, length, true);
    head.setUint16(26, nameBytes.length, true);
    head.setUint16(28, 0, true);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014B50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, this.when.time, true);
    cd.setUint16(14, this.when.date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, length, true);
    cd.setUint32(24, length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, this.offset, true);
    this.central.push(cd.buffer, nameBytes);

    this.offset += 30 + nameBytes.length + length;
    return new Blob([head.buffer, nameBytes]);
  }

  addText(name, text) { this.add(name, enc.encode(text)); }

  finish(type = 'application/zip') {
    const blob = new Blob([...this.parts, this.end()], { type });
    this.parts = [];
    return blob;
  }

  // The directory that closes the zip.
  end() {
    const cdSize = this.central.reduce((s, p) => s + p.byteLength, 0);
    const count = this.central.length / 2;
    if (count > 65535 || this.offset + cdSize > 0xFFFFFFFF) throw new Error('zip-too-big');
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054B50, true);
    end.setUint16(8, count, true);
    end.setUint16(10, count, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, this.offset, true);
    const blob = new Blob([...this.central, end.buffer]);
    this.central = [];
    return blob;
  }
}

// Reads the entry list of a zip File/Blob without loading it all.
// Returns Map name -> { offset, size, crc, method }.
export async function readZipIndex(file) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not-a-zip');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const entries = new Map();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014B50) throw new Error('bad-zip');
    const method = cd.getUint16(p + 10, true);
    const crc = cd.getUint32(p + 16, true);
    const size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    entries.set(name, { local, size, crc, method });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// Reads one stored entry's bytes (and checks its CRC).
export async function readZipEntry(file, entry) {
  if (entry.method !== 0) throw new Error('compressed-zip');
  const head = new DataView(await file.slice(entry.local, entry.local + 30).arrayBuffer());
  if (head.getUint32(0, true) !== 0x04034B50) throw new Error('bad-zip');
  const start = entry.local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const buf = await file.slice(start, start + entry.size).arrayBuffer();
  if (crc32(new Uint8Array(buf)) !== entry.crc) throw new Error('crc');
  return buf;
}
