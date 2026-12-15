const enc = new TextEncoder();
const dec = new TextDecoder();

export type InflateRaw = (data: Uint8Array, maxOutputLength: number) => Uint8Array;

export function unzip(buf: Uint8Array, inflateRaw: InflateRaw, only?: string): Map<string, Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let end = buf.length - 22;
  while (end >= Math.max(0, buf.length - 65_557) && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buf.length)) end--;
  if (end < Math.max(0, buf.length - 65_557)) throw new Error("ZIP directory missing.");

  const out = new Map<string, Uint8Array>();
  let offset = u32(end + 16);
  let remaining = 32 * 1024 * 1024;
  for (let n = 0; n < u16(end + 10); n++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw new Error("Corrupt ZIP directory.");
    const method = u16(offset + 10);
    const compressed = u32(offset + 20);
    const size = u32(offset + 24);
    const local = u32(offset + 42);
    const nameEnd = offset + 46 + u16(offset + 28);
    const name = dec.decode(buf.subarray(offset + 46, nameEnd));
    offset = nameEnd + u16(offset + 30) + u16(offset + 32);
    if (offset > end) throw new Error("Corrupt ZIP directory.");
    if ((only && name !== only) || (method !== 0 && method !== 8)) continue;

    if (local + 30 > end || u32(local) !== 0x04034b50) throw new Error("Corrupt ZIP entry.");
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressed > end || (method === 0 && compressed !== size)) throw new Error("Corrupt ZIP entry.");
    if (size > remaining) throw new Error("Uncompressed ZIP content exceeds 32 MB.");
    const data = buf.subarray(start, start + compressed);
    const decoded = method === 0 ? data : inflateRaw(data, Math.max(1, size));
    if (decoded.length !== size) throw new Error("Corrupt ZIP entry size.");
    remaining -= decoded.length;
    out.set(name, decoded);
    if (only) break;
  }
  return out;
}

let CRC: Uint32Array | null = null;
export function crc32(bytes: Uint8Array) {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP archive with stored (uncompressed) entries. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, 0x21, true); // 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, 0, true);
    cd.setUint16(14, 0x21, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let i = 0;
  for (const p of all) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

