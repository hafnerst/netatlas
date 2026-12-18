/**
 * A small deterministic zlib compressor for the PDF's content streams
 * (/FlateDecode): LZ77 with hash chains and the fixed Huffman code of
 * RFC 1951 (block type 1), wrapped as RFC 1950. DOM-free, synchronous
 * (CompressionStream is async and browser-only). The same input always
 * gives the same bytes.
 */

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

class Bits {
  out: number[] = [];
  private acc = 0;
  private n = 0;
  /** `count` bits of `v`, least significant first (extra bits, headers) */
  bits(v: number, count: number): void {
    this.acc |= v << this.n;
    this.n += count;
    while (this.n >= 8) {
      this.out.push(this.acc & 255);
      this.acc >>>= 8;
      this.n -= 8;
    }
  }
  /** a Huffman code: most significant bit first */
  code(v: number, len: number): void {
    let r = 0;
    for (let i = 0; i < len; i++) r |= ((v >> i) & 1) << (len - 1 - i);
    this.bits(r, len);
  }
  finish(): number[] {
    if (this.n > 0) this.out.push(this.acc & 255);
    this.acc = 0;
    this.n = 0;
    return this.out;
  }
}

function literal(b: Bits, sym: number): void {
  if (sym < 144) b.code(0x30 + sym, 8);
  else if (sym < 256) b.code(0x190 + sym - 144, 9);
  else if (sym < 280) b.code(sym - 256, 7);
  else b.code(0xc0 + sym - 280, 8);
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** `data` as a zlib stream (RFC 1950) holding one fixed-Huffman deflate block. */
export function zlibCompress(data: Uint8Array): Uint8Array {
  const b = new Bits();
  b.bits(1, 1); // final block
  b.bits(1, 2); // fixed Huffman
  const HASH = 1 << 15;
  const head = new Int32Array(HASH).fill(-1);
  const prev = new Int32Array(data.length).fill(-1);
  const hash = (i: number): number => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & (HASH - 1);
  const insert = (i: number): void => {
    if (i + 2 < data.length) {
      const h = hash(i);
      prev[i] = head[h];
      head[h] = i;
    }
  };
  let i = 0;
  while (i < data.length) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + 2 < data.length) {
      let cand = head[hash(i)];
      let chain = 32;
      while (cand >= 0 && chain-- > 0 && i - cand <= 32768) {
        let l = 0;
        while (l < 258 && i + l < data.length && data[cand + l] === data[i + l]) l++;
        if (l > bestLen) {
          bestLen = l;
          bestDist = i - cand;
          if (l === 258) break;
        }
        cand = prev[cand];
      }
    }
    if (bestLen >= 3) {
      let li = 28;
      while (LEN_BASE[li] > bestLen) li--;
      literal(b, 257 + li);
      if (LEN_EXTRA[li]) b.bits(bestLen - LEN_BASE[li], LEN_EXTRA[li]);
      let di = 29;
      while (DIST_BASE[di] > bestDist) di--;
      b.code(di, 5);
      if (DIST_EXTRA[di]) b.bits(bestDist - DIST_BASE[di], DIST_EXTRA[di]);
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else {
      literal(b, data[i]);
      insert(i);
      i++;
    }
  }
  literal(b, 256);
  const body = b.finish();
  const ad = adler32(data);
  const out = new Uint8Array(2 + body.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  out.set(body, 2);
  out[out.length - 4] = ad >>> 24;
  out[out.length - 3] = (ad >>> 16) & 255;
  out[out.length - 2] = (ad >>> 8) & 255;
  out[out.length - 1] = ad & 255;
  return out;
}
