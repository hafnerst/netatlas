/**
 * Zip for the ruleset workbooks (.xlsx, .xlsm): a deterministic writer of
 * stored entries, and a reader for untrusted files.
 *
 *  - The writer deflates (method 8) with the PDF's deterministic compressor
 *    (model/pdf-deflate.ts), or stores (method 0): the same input always
 *    gives the same bytes (a fixed time stamp, no extra fields, no comment,
 *    entries in the given order). Deflate is the default: a full ruleset
 *    (5,000 rows) is about 11 MB of sheet XML, over the reader's 8 MiB file
 *    cap if stored, about 0.5 MB deflated.
 *  - The reader trusts nothing in the file. It reads the central directory
 *    only (found from the end), refuses what a workbook never needs
 *    (encryption, zip64, several disks, odd names, duplicates), keeps every
 *    size under a cap before reading it, and gives a part's bytes only on
 *    request: a caller reads the few parts it needs, so whatever else the
 *    file holds (macros, overlapping entries) is never unpacked. A
 *    compressed part is inflated by the capped stream of model-link.ts and
 *    checked against its CRC-32 and size.
 *
 * Messages are fixed texts (never a name from the file). DOM-free; the
 * inflate needs DecompressionStream (browsers, Node 18+).
 */
import { inflate } from './model-link';
import { zlibCompress } from './pdf-deflate';

/** The reader's limits (DECISIONS-RULESETS 18). */
export interface ZipCaps {
  /** the whole file */
  maxFile: number;
  /** entries in the central directory */
  maxEntries: number;
  /** one part, uncompressed */
  maxPart: number;
  /** all parts read from one file, uncompressed */
  maxTotal: number;
}

export const ZIP_CAPS: ZipCaps = { maxFile: 8 * 1024 * 1024, maxEntries: 256, maxPart: 16 * 1024 * 1024, maxTotal: 32 * 1024 * 1024 };

// ------------------------------------------------------------------ CRC-32

let crcTable: Uint32Array | null = null;

/** CRC-32 (ISO-HDLC, the zip one) of `b`. */
export function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------------ writer

export interface ZipFile {
  /** the part's name in the zip (ASCII, "/" separated, no leading "/") */
  name: string;
  data: Uint8Array;
}

/** DOS time 00:00:00 and date 1980-01-01: the same in every file. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** A zip of stored entries, in the given order; the same files always give the same bytes. */
export function storedZip(files: ZipFile[]): Uint8Array {
  return zipFiles(files, false);
}

/** A zip of the files in the given order, deflated (raw deflate: zlibCompress without its header and checksum) or stored; deterministic. */
export function zipFiles(files: ZipFile[], deflate = true): Uint8Array {
  const enc = new TextEncoder();
  const names = files.map((f) => enc.encode(f.name));
  const bodies = files.map((f) => (deflate ? zlibCompress(f.data).subarray(2, -4) : f.data));
  const method = deflate ? 8 : 0;
  let size = 22;
  for (let i = 0; i < files.length; i++) size += 30 + names[i].length + bodies[i].length + 46 + names[i].length;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  const offsets: number[] = [];
  const crcs: number[] = [];
  let o = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const crc = crc32(f.data);
    offsets.push(o);
    crcs.push(crc);
    dv.setUint32(o, 0x04034b50, true);
    dv.setUint16(o + 4, 20, true); // version needed
    dv.setUint16(o + 6, 0x0800, true); // flags: names are UTF-8
    dv.setUint16(o + 8, method, true);
    dv.setUint16(o + 10, DOS_TIME, true);
    dv.setUint16(o + 12, DOS_DATE, true);
    dv.setUint32(o + 14, crc, true);
    dv.setUint32(o + 18, bodies[i].length, true);
    dv.setUint32(o + 22, f.data.length, true);
    dv.setUint16(o + 26, names[i].length, true);
    dv.setUint16(o + 28, 0, true);
    out.set(names[i], o + 30);
    o += 30 + names[i].length;
    out.set(bodies[i], o);
    o += bodies[i].length;
  }
  const cd = o;
  for (let i = 0; i < files.length; i++) {
    dv.setUint32(o, 0x02014b50, true);
    dv.setUint16(o + 4, 20, true); // version made by (MS-DOS, 2.0)
    dv.setUint16(o + 6, 20, true);
    dv.setUint16(o + 8, 0x0800, true);
    dv.setUint16(o + 10, method, true);
    dv.setUint16(o + 12, DOS_TIME, true);
    dv.setUint16(o + 14, DOS_DATE, true);
    dv.setUint32(o + 16, crcs[i], true);
    dv.setUint32(o + 20, bodies[i].length, true);
    dv.setUint32(o + 24, files[i].data.length, true);
    dv.setUint16(o + 28, names[i].length, true);
    // extra, comment, disk, internal and external attributes: 0
    dv.setUint32(o + 42, offsets[i], true);
    out.set(names[i], o + 46);
    o += 46 + names[i].length;
  }
  dv.setUint32(o, 0x06054b50, true);
  dv.setUint16(o + 8, files.length, true);
  dv.setUint16(o + 10, files.length, true);
  dv.setUint32(o + 12, o - cd, true);
  dv.setUint32(o + 16, cd, true);
  return out;
}

// ------------------------------------------------------------------ reader

/** One entry of the central directory, checked. */
export interface ZipEntry {
  name: string;
  method: 0 | 8;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** A zip's central directory: its entries by name, and where the directory starts (every part's data lies before it). */
export interface ZipDirectory {
  bytes: Uint8Array;
  entries: Map<string, ZipEntry>;
  directoryStart: number;
  caps: ZipCaps;
  /** uncompressed bytes still allowed to be read from this file (maxTotal) */
  budget: number;
}

export type ZipError = { error: string };

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Is this name one a workbook part can have? (relative, "/" separated, no "." or ".." part, no control or "\"). */
function plainName(name: string): boolean {
  if (!name || name.length > 512 || name[0] === '/' || /[\u0000-\u001f\u007f\\:]/.test(name)) return false;
  for (const seg of name.split('/')) if (seg === '.' || seg === '..') return false;
  return true;
}

/** The central directory of a zip, or why the file is refused. Reads no part's data. */
export function readZipDirectory(bytes: Uint8Array, caps: ZipCaps = ZIP_CAPS): ZipDirectory | ZipError {
  if (bytes.length > caps.maxFile) return { error: `The file is larger than ${caps.maxFile / 1048576} MiB.` };
  if (bytes.length >= 8 && OLE.every((v, i) => bytes[i] === v)) return { error: 'The file is an encrypted (password-protected) workbook or an old .xls file. Save it without a password, as .xlsx.' };
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return { error: 'The file is not an .xlsx or .xlsm workbook (not a zip file).' };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // the end of central directory record: its comment must run exactly to the end of the file
  let eocd = -1;
  for (let p = bytes.length - 22; p >= 0 && p >= bytes.length - 22 - 65535; p--) {
    if (dv.getUint32(p, true) === 0x06054b50 && p + 22 + dv.getUint16(p + 20, true) === bytes.length) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) return { error: 'The workbook is damaged: its zip directory was not found.' };
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) return { error: 'The workbook uses the zip64 format, which is not supported.' };
  const disk = dv.getUint16(eocd + 4, true);
  const cdDisk = dv.getUint16(eocd + 6, true);
  const onDisk = dv.getUint16(eocd + 8, true);
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdStart = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdStart === 0xffffffff) return { error: 'The workbook uses the zip64 format, which is not supported.' };
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) return { error: 'The workbook is split over several files, which is not supported.' };
  if (count > caps.maxEntries) return { error: `The workbook has more than ${caps.maxEntries} parts.` };
  if (cdStart + cdSize > eocd) return { error: 'The workbook is damaged: its zip directory lies outside the file.' };
  const entries = new Map<string, ZipEntry>();
  const dec = new TextDecoder('utf-8', { fatal: true });
  let p = cdStart;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdStart + cdSize || dv.getUint32(p, true) !== 0x02014b50) return { error: 'The workbook is damaged: its zip directory is cut or wrong.' };
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const diskStart = dv.getUint16(p + 34, true);
    const local = dv.getUint32(p + 42, true);
    const next = p + 46 + nlen + xlen + clen;
    if (next > cdStart + cdSize) return { error: 'The workbook is damaged: its zip directory is cut or wrong.' };
    if (flags & 0x41) return { error: 'The workbook is encrypted. Save it without a password, as .xlsx.' };
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff || diskStart !== 0) return { error: 'The workbook uses the zip64 format, which is not supported.' };
    if (method !== 0 && method !== 8) return { error: 'The workbook uses a zip compression method other than deflate, which is not supported.' };
    let name: string;
    try {
      name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    } catch {
      return { error: 'The workbook is damaged: a part has a name that is not readable.' };
    }
    if (!plainName(name)) return { error: 'The workbook has a part with a name no workbook has (an absolute path, "..", "\\" or a control character).' };
    if (entries.has(name)) return { error: 'The workbook has two parts with the same name.' };
    if (local + 30 > cdStart) return { error: 'The workbook is damaged: a part lies outside the file.' };
    entries.set(name, { name, method: method as 0 | 8, crc, compressedSize: csize, size: usize, localOffset: local });
    p = next;
  }
  return { bytes, entries, directoryStart: cdStart, caps, budget: caps.maxTotal };
}

/** The uncompressed bytes of one part, checked (local header, caps, size, CRC-32), or why not. Counts against the file's budget. */
export async function readZipPart(dir: ZipDirectory, name: string): Promise<{ data: Uint8Array } | ZipError> {
  const e = dir.entries.get(name);
  if (!e) return { error: 'The workbook lacks a part it needs.' };
  if (e.size > dir.caps.maxPart) return { error: `A part of the workbook is larger than ${dir.caps.maxPart / 1048576} MiB.` };
  if (e.size > dir.budget) return { error: `The workbook's parts together are larger than ${dir.caps.maxTotal / 1048576} MiB.` };
  const b = dir.bytes;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const lo = e.localOffset;
  if (dv.getUint32(lo, true) !== 0x04034b50) return { error: 'The workbook is damaged: a part does not start where its directory says.' };
  const nlen = dv.getUint16(lo + 26, true);
  const xlen = dv.getUint16(lo + 28, true);
  const start = lo + 30 + nlen + xlen;
  const end = start + e.compressedSize;
  if (end > dir.directoryStart) return { error: 'The workbook is damaged: a part lies outside the file.' };
  const lname = b.subarray(lo + 30, lo + 30 + nlen);
  const cname = new TextEncoder().encode(e.name);
  if (lname.length !== cname.length || lname.some((v, i) => v !== cname[i])) return { error: 'The workbook is damaged: a part\'s two names differ.' };
  const raw = b.subarray(start, end);
  let data: Uint8Array | null;
  if (e.method === 0) {
    if (e.compressedSize !== e.size) return { error: 'The workbook is damaged: a part has the wrong size.' };
    data = raw;
  } else {
    if (typeof DecompressionStream !== 'function') return { error: 'This browser cannot read compressed workbooks (no decompression).' };
    try {
      data = await inflate(raw, e.size);
    } catch {
      return { error: 'The workbook is damaged: a part does not decompress.' };
    }
    if (!data) return { error: 'The workbook is damaged: a part decompresses to more than its directory says.' };
  }
  if (data.length !== e.size) return { error: 'The workbook is damaged: a part has the wrong size.' };
  if (crc32(data) !== e.crc) return { error: 'The workbook is damaged: a part fails its checksum.' };
  dir.budget -= data.length;
  return { data };
}
