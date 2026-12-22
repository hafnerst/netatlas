/**
 * The VBA project of an exported macro-enabled workbook (.xlsm):
 * xl/vbaProject.bin, written without a dependency and byte for byte the
 * same for the same modules.
 *
 *  - A Compound File (MS-CFB, version 3, 512-byte sectors; streams under
 *    4,096 bytes in the mini stream) holding the VBA storage of MS-OVBA:
 *    `VBA/dir` (the project's records, compressed), `VBA/_VBA_PROJECT`
 *    (version 0xFFFF: no compiled cache, so Office compiles the source),
 *    one stream per module (its source, compressed), `PROJECT` (the
 *    project's text properties) and `PROJECTwm` (module names).
 *  - MS-OVBA compression (2.4.1) and the data "encryption" (2.4.3, an
 *    obfuscation, not protection) of the PROJECT stream's CMG, DPB and GC
 *    values: no protection, no password, visible. Fixed seed, fixed project
 *    id, zero time stamps: deterministic.
 *
 * Security: the module sources are fixed code (model/ruleset-vba.ts and the
 * two document modules below), never model text. Cell data is never put
 * into code: the macros read the sheet at run time. Sources must be ASCII
 * (checked here: a source with any other character is refused).
 *
 * DOM-free.
 */

export interface VbaModule {
  /** the module's name: letters, digits and "_", starting with a letter, at most 31 characters */
  name: string;
  /** a document module belongs to the workbook or a sheet (its codeName); a standard module holds procedures */
  type: 'document' | 'standard';
  /** the source as VBA stores it: Attribute lines first, CRLF line ends, ASCII */
  source: string;
}

// ------------------------------------------------------------------ MS-OVBA compression (2.4.1)

/** `data` as an MS-OVBA CompressedContainer (signature 0x01, chunks of up to 4,096 bytes). */
export function ovbaCompress(data: Uint8Array): Uint8Array {
  // an empty input is the signature alone: no chunk
  const out: number[] = [1];
  for (let start = 0; start < data.length; start += 4096) {
    const end = Math.min(start + 4096, data.length);
    const chunk: number[] = [];
    let cur = start;
    while (cur < end) {
      const flagAt = chunk.length;
      chunk.push(0);
      let flags = 0;
      for (let bit = 0; bit < 8 && cur < end; bit++) {
        // the copy token's split depends on how far into the chunk we are
        const diff = cur - start;
        let bitCount = 4;
        while (1 << bitCount < diff) bitCount++;
        const maxLen = (0xffff >> bitCount) + 3;
        let bestLen = 0;
        let bestOff = 0;
        for (let cand = cur - 1; cand >= start; cand--) {
          let len = 0;
          while (len < maxLen && cur + len < end && data[cand + len] === data[cur + len]) len++;
          if (len > bestLen) {
            bestLen = len;
            bestOff = cur - cand;
          }
        }
        if (bestLen >= 3) {
          const token = ((bestOff - 1) << (16 - bitCount)) | (bestLen - 3);
          chunk.push(token & 255, token >> 8);
          flags |= 1 << bit;
          cur += bestLen;
        } else {
          chunk.push(data[cur]);
          cur++;
        }
      }
      chunk[flagAt] = flags;
    }
    if (chunk.length > 4096 && end - start === 4096) {
      // incompressible: a raw chunk of exactly 4,096 bytes
      out.push(0xff, 0x3f);
      for (let i = start; i < end; i++) out.push(data[i]);
    } else {
      const header = ((chunk.length + 2 - 3) & 0x0fff) | (0b011 << 12) | 0x8000;
      out.push(header & 255, header >> 8);
      for (const b of chunk) out.push(b);
    }
  }
  return new Uint8Array(out);
}

/** An MS-OVBA CompressedContainer decompressed (for the tests and any reader). Throws on a malformed container. */
export function ovbaDecompress(c: Uint8Array): Uint8Array {
  if (c[0] !== 1) throw new Error('not a compressed container');
  const out: number[] = [];
  let p = 1;
  while (p < c.length) {
    const header = c[p] | (c[p + 1] << 8);
    const size = (header & 0x0fff) + 3;
    if (((header >> 12) & 7) !== 3) throw new Error('bad chunk signature');
    const chunkEnd = p + size;
    p += 2;
    const dStart = out.length;
    if (!(header & 0x8000)) {
      for (let i = 0; i < 4096; i++) out.push(c[p + i]);
      p += 4096;
      continue;
    }
    while (p < chunkEnd) {
      const flags = c[p++];
      for (let bit = 0; bit < 8 && p < chunkEnd; bit++) {
        if (!(flags & (1 << bit))) {
          out.push(c[p++]);
          continue;
        }
        const token = c[p] | (c[p + 1] << 8);
        p += 2;
        const diff = out.length - dStart;
        let bitCount = 4;
        while (1 << bitCount < diff) bitCount++;
        const len = (token & (0xffff >> bitCount)) + 3;
        const off = (token >> (16 - bitCount)) + 1;
        if (off > diff) throw new Error('copy token before the chunk');
        for (let i = 0; i < len; i++) out.push(out[out.length - off]);
      }
    }
  }
  return new Uint8Array(out);
}

// ------------------------------------------------------------------ data encryption (2.4.3)

/** The fixed project id (a GUID chosen for NetAtlas workbooks): the same bytes every time. */
export const VBA_PROJECT_ID = '{4E657441-746C-6173-2D52-756C65736574}';
const SEED = 0x2a;

/** MS-OVBA data encryption of `data` for the project id, as the PROJECT stream writes it (upper-case hex). */
export function ovbaEncrypt(data: Uint8Array, projectId: string = VBA_PROJECT_ID, seed: number = SEED): string {
  let projKey = 0;
  for (let i = 0; i < projectId.length; i++) projKey = (projKey + projectId.charCodeAt(i)) & 255;
  const out: number[] = [seed, seed ^ 2, seed ^ projKey];
  let unenc1 = projKey;
  let enc1 = seed ^ projKey;
  let enc2 = seed ^ 2;
  const put = (b: number): void => {
    const e = b ^ ((enc2 + unenc1) & 255);
    out.push(e);
    enc2 = enc1;
    enc1 = e;
    unenc1 = b;
  };
  const ignored = (seed & 6) / 2;
  for (let i = 0; i < ignored; i++) put(0);
  const n = data.length;
  for (const b of [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]) put(b);
  for (const b of data) put(b);
  return out.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
}

/** The inverse of ovbaEncrypt (for the tests): the data bytes. */
export function ovbaDecrypt(hex: string): Uint8Array {
  const b = (hex.match(/../g) || []).map((h) => parseInt(h, 16));
  const seed = b[0];
  const projKey = b[2] ^ seed;
  let unenc1 = projKey;
  let enc1 = b[2];
  let enc2 = b[1];
  let p = 3;
  const get = (): number => {
    const e = b[p++];
    const d = e ^ ((enc2 + unenc1) & 255);
    enc2 = enc1;
    enc1 = e;
    unenc1 = d;
    return d;
  };
  for (let i = 0; i < (seed & 6) / 2; i++) get();
  const n = get() | (get() << 8) | (get() << 16) | (get() << 24);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = get();
  return out;
}

// ------------------------------------------------------------------ the VBA storage's streams

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
const utf16 = (s: string): number[] => {
  const o: number[] = [];
  for (let i = 0; i < s.length; i++) o.push(s.charCodeAt(i) & 255, s.charCodeAt(i) >> 8);
  return o;
};
const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const rec = (id: number, data: number[]): number[] => u16(id).concat(u32(data.length), data);

/** The document modules' attributes (the workbook's and a worksheet's class). */
const DOC_BASE = { workbook: '0{00020819-0000-0000-C000-000000000046}', sheet: '0{00020820-0000-0000-C000-000000000046}' };

/** A document module's source: its attributes, then `code`. `of`: the workbook or a worksheet. */
export function documentModuleSource(name: string, of: 'workbook' | 'sheet', code: string): string {
  return (
    [
      `Attribute VB_Name = "${name}"`,
      `Attribute VB_Base = "${DOC_BASE[of]}"`,
      'Attribute VB_GlobalNameSpace = False',
      'Attribute VB_Creatable = False',
      'Attribute VB_PredeclaredId = True',
      'Attribute VB_Exposed = True',
      'Attribute VB_TemplateDerived = False',
      'Attribute VB_Customizable = True',
    ].join('\r\n') +
    '\r\n' +
    code
  );
}

const STDOLE = '*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation';

/** The `VBA/dir` stream's records (uncompressed): project information, the stdole reference, the modules. */
function dirRecords(modules: VbaModule[]): Uint8Array {
  const name = 'VBAProject';
  let d: number[] = [];
  d = d.concat(rec(0x0001, u32(1))); // SYSKIND: 32-bit Windows
  d = d.concat(rec(0x0002, u32(0x0409))); // LCID
  d = d.concat(rec(0x0014, u32(0x0409))); // LCIDINVOKE
  d = d.concat(rec(0x0003, u16(1252))); // CODEPAGE
  d = d.concat(rec(0x0004, ascii(name)));
  d = d.concat(rec(0x0005, []), rec(0x0040, [])); // DOCSTRING and its Unicode form
  d = d.concat(rec(0x0006, []), rec(0x003d, [])); // HELPFILEPATH 1 and 2
  d = d.concat(rec(0x0007, u32(0))); // HELPCONTEXT
  d = d.concat(rec(0x0008, u32(0))); // LIBFLAGS
  d = d.concat(u16(0x0009), u32(4), u32(1), u16(0)); // VERSION (its size field is 4, its data 6 bytes: the format's quirk)
  d = d.concat(rec(0x000c, []), rec(0x003c, [])); // CONSTANTS and their Unicode form
  // the reference to OLE Automation (stdole), as Office writes it
  d = d.concat(rec(0x0016, ascii('stdole')), rec(0x003e, utf16('stdole')));
  const libid = ascii(STDOLE);
  d = d.concat(rec(0x000d, u32(libid.length).concat(libid, u32(0), u16(0))));
  d = d.concat(rec(0x000f, u16(modules.length)), rec(0x0013, u16(0xffff)));
  for (const m of modules) {
    d = d.concat(rec(0x0019, ascii(m.name)), rec(0x0047, utf16(m.name)));
    d = d.concat(rec(0x001a, ascii(m.name)), rec(0x0032, utf16(m.name)));
    d = d.concat(rec(0x001c, []), rec(0x0048, []));
    d = d.concat(rec(0x0031, u32(0))); // the source starts at 0: no compiled code before it
    d = d.concat(rec(0x001e, u32(0)), rec(0x002c, u16(0xffff)));
    d = d.concat(rec(m.type === 'document' ? 0x0022 : 0x0021, []));
    d = d.concat(rec(0x002b, []));
  }
  d = d.concat(rec(0x0010, []));
  return new Uint8Array(d);
}

/** The PROJECT stream: the project's id, its modules, no protection, no password, visible. */
function projectText(modules: VbaModule[]): string {
  const lines = [`ID="${VBA_PROJECT_ID}"`];
  for (const m of modules) lines.push(m.type === 'document' ? `Document=${m.name}/&H00000000` : `Module=${m.name}`);
  lines.push('Name="VBAProject"', 'HelpContextID="0"', 'VersionCompatible32="393222000"');
  lines.push(`CMG="${ovbaEncrypt(new Uint8Array(4))}"`, `DPB="${ovbaEncrypt(new Uint8Array(1))}"`, `GC="${ovbaEncrypt(new Uint8Array([0xff]))}"`);
  lines.push('', '[Host Extender Info]', '&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000', '', '[Workspace]');
  for (const m of modules) lines.push(`${m.name}=0, 0, 0, 0, C`);
  return lines.join('\r\n') + '\r\n';
}

function projectWm(modules: VbaModule[]): Uint8Array {
  let d: number[] = [];
  for (const m of modules) d = d.concat(ascii(m.name), [0], utf16(m.name), [0, 0]);
  return new Uint8Array(d.concat([0, 0]));
}

// ------------------------------------------------------------------ Compound File (MS-CFB v3)

interface CfbNode {
  name: string;
  /** a stream's bytes; a storage has `children` */
  data?: Uint8Array;
  children?: CfbNode[];
}

const FREE = 0xffffffff;
const END = 0xfffffffe;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;

/** CFB's order of siblings: shorter names first, then by upper-case code units. */
function cfbCompare(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A Compound File of the tree under the root storage: deterministic (no times, no CLSIDs, all nodes black). */
export function cfbBytes(rootChildren: CfbNode[]): Uint8Array {
  // flatten: directory entries in a fixed order (pre-order, siblings sorted)
  interface Entry {
    node: CfbNode;
    type: 1 | 2 | 5;
    left: number;
    right: number;
    child: number;
    start: number;
    size: number;
  }
  const entries: Entry[] = [{ node: { name: 'Root Entry', children: rootChildren }, type: 5, left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, start: END, size: 0 }];
  const addKids = (parent: Entry): void => {
    const kids = (parent.node.children || []).slice().sort((a, b) => cfbCompare(a.name, b.name));
    const ids = kids.map((k) => {
      entries.push({ node: k, type: k.children ? 1 : 2, left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, start: END, size: 0 });
      return entries.length - 1;
    });
    // a balanced binary search tree of the siblings
    const build = (lo: number, hi: number): number => {
      if (lo > hi) return NOSTREAM;
      const mid = (lo + hi) >> 1;
      entries[ids[mid]].left = build(lo, mid - 1);
      entries[ids[mid]].right = build(mid + 1, hi);
      return ids[mid];
    };
    parent.child = build(0, ids.length - 1);
    for (const id of ids) if (entries[id].type === 1) addKids(entries[id]);
  };
  addKids(entries[0]);
  // the mini stream: every stream under 4,096 bytes, in 64-byte mini sectors
  const mini: number[] = [];
  const miniFat: number[] = [];
  const big: Entry[] = [];
  for (const e of entries) {
    if (e.type !== 2) continue;
    const d = e.node.data as Uint8Array;
    e.size = d.length;
    if (d.length >= 4096) {
      big.push(e);
      continue;
    }
    if (!d.length) {
      e.start = END;
      continue;
    }
    const first = mini.length / 64;
    const n = Math.ceil(d.length / 64);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : first + i + 1);
    for (let i = 0; i < n * 64; i++) mini.push(i < d.length ? d[i] : 0);
    e.start = first;
  }
  const sectors = (bytes: number): number => Math.ceil(bytes / 512);
  const dirSectors = sectors(entries.length * 128);
  const miniFatSectors = sectors(miniFat.length * 4);
  const miniSectors = sectors(mini.length);
  const bigSectors = big.reduce((s, e) => s + sectors(e.size), 0);
  const other = dirSectors + miniFatSectors + miniSectors + bigSectors;
  let fatSectors = 1;
  while (fatSectors * 128 < fatSectors + other) fatSectors++;
  if (fatSectors > 109) throw new Error('the VBA project is too large for a file without DIFAT sectors');
  const total = fatSectors + other;
  const fat: number[] = new Array(fatSectors * 128).fill(FREE);
  let s = 0;
  for (let i = 0; i < fatSectors; i++) fat[s++] = FATSECT;
  const chain = (n: number): number => {
    const first = s;
    for (let i = 0; i < n; i++, s++) fat[s] = i === n - 1 ? END : s + 1;
    return n ? first : END;
  };
  const dirStart = chain(dirSectors);
  const miniFatStart = chain(miniFatSectors);
  const miniStart = chain(miniSectors);
  for (const e of big) e.start = chain(sectors(e.size));
  entries[0].start = mini.length ? miniStart : END;
  entries[0].size = mini.length;
  const out = new Uint8Array(512 + total * 512);
  const dv = new DataView(out.buffer);
  // header
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((b, i) => (out[i] = b));
  dv.setUint16(24, 0x003e, true);
  dv.setUint16(26, 3, true);
  dv.setUint16(28, 0xfffe, true);
  dv.setUint16(30, 9, true);
  dv.setUint16(32, 6, true);
  dv.setUint32(44, fatSectors, true);
  dv.setUint32(48, dirStart, true);
  dv.setUint32(56, 4096, true);
  dv.setUint32(60, miniFatSectors ? miniFatStart : END, true);
  dv.setUint32(64, miniFatSectors, true);
  dv.setUint32(68, END, true);
  dv.setUint32(72, 0, true);
  for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i < fatSectors ? i : FREE, true);
  const at = (sector: number): number => 512 + sector * 512;
  fat.forEach((v, i) => dv.setUint32(at(0) + i * 4, v, true));
  // directory
  for (let i = 0; i < dirSectors * 4; i++) {
    const o = at(dirStart) + i * 128;
    const e = entries[i];
    if (!e) {
      dv.setUint32(o + 68, NOSTREAM, true);
      dv.setUint32(o + 72, NOSTREAM, true);
      dv.setUint32(o + 76, NOSTREAM, true);
      continue;
    }
    const n = e.node.name;
    if (n.length > 31) throw new Error('a CFB name has at most 31 characters');
    for (let k = 0; k < n.length; k++) dv.setUint16(o + k * 2, n.charCodeAt(k), true);
    dv.setUint16(o + 64, (n.length + 1) * 2, true);
    out[o + 66] = e.type;
    out[o + 67] = 1; // black
    dv.setUint32(o + 68, e.left, true);
    dv.setUint32(o + 72, e.right, true);
    dv.setUint32(o + 76, e.child, true);
    dv.setUint32(o + 116, e.type === 1 ? 0 : e.start, true);
    dv.setUint32(o + 120, e.type === 1 ? 0 : e.size, true);
  }
  // mini FAT, mini stream, big streams
  for (let i = 0; i < miniFatSectors * 128; i++) dv.setUint32(at(miniFatStart) + i * 4, i < miniFat.length ? miniFat[i] : FREE, true);
  if (mini.length) out.set(mini, at(miniStart));
  for (const e of big) out.set(e.node.data as Uint8Array, at(e.start));
  return out;
}

// ------------------------------------------------------------------ the project

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,30}$/;

/** xl/vbaProject.bin for these modules (document modules first, as Office writes them). Throws on a bad name or a non-ASCII source. */
export function vbaProjectBin(modules: VbaModule[]): Uint8Array {
  const names = new Set<string>();
  for (const m of modules) {
    if (!NAME.test(m.name) || names.has(m.name.toLowerCase())) throw new Error(`"${m.name}" cannot be a VBA module name`);
    names.add(m.name.toLowerCase());
    for (let i = 0; i < m.source.length; i++) {
      const c = m.source.charCodeAt(i);
      if (c > 0x7e || (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d)) throw new Error(`the source of the VBA module ${m.name} is not plain ASCII`);
    }
  }
  const enc = (s: string): Uint8Array => new Uint8Array(ascii(s));
  const vba: CfbNode[] = [
    { name: 'dir', data: ovbaCompress(dirRecords(modules)) },
    { name: '_VBA_PROJECT', data: new Uint8Array([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) },
  ];
  for (const m of modules) vba.push({ name: m.name, data: ovbaCompress(enc(m.source)) });
  return cfbBytes([
    { name: 'VBA', children: vba },
    { name: 'PROJECT', data: enc(projectText(modules)) },
    { name: 'PROJECTwm', data: projectWm(modules) },
  ]);
}
