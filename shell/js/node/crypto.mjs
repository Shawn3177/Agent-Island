// Node 的 crypto 里灵动岛用到的：当场算出来的 sha256（浏览器自带的那个要等）。
import { Buffer } from './buffer.mjs';

const primes = [];
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) | 0;
const K = Int32Array.from(primes, (p) => frac(Math.cbrt(p)));
const H = Int32Array.from(primes.slice(0, 8), (p) => frac(Math.sqrt(p)));

export function sha256(data) {
  const n = data.length;
  const all = new Uint8Array(((n + 8) >> 6 << 6) + 64);
  all.set(data);
  all[n] = 0x80;
  const view = new DataView(all.buffer);
  view.setUint32(all.length - 8, Math.floor(n / 2 ** 29));
  view.setUint32(all.length - 4, n << 3);
  const h = Int32Array.from(H);
  const w = new Int32Array(64);
  const rot = (x, k) => (x >>> k) | (x << (32 - k));
  for (let at = 0; at < all.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) w[i] = (w[i - 16] + w[i - 7] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    let [a, b, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) {
      const t = (z + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const u = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [z, g, f, e, d, c, b, a] = [g, f, e, (d + t) | 0, c, b, a, (t + u) | 0];
    }
    [a, b, c, d, e, f, g, z].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out = new Buffer(32);
  h.forEach((x, i) => new DataView(out.buffer).setInt32(i * 4, x));
  return out;
}

export const createHash = () => {
  const parts = [];
  const hash = { update: (x) => (parts.push(typeof x === 'string' ? Buffer.from(x) : x), hash), digest: (enc) => (enc ? sha256(Buffer.concat(parts)).toString(enc) : sha256(Buffer.concat(parts))) };
  return hash;
};
export default { createHash };
