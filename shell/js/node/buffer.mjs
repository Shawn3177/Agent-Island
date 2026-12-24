// Node 的 Buffer 里灵动岛用到的几样。
const utf8 = new TextEncoder();
const DECODE = { utf8: 'utf-8', 'utf-8': 'utf-8', utf16le: 'utf-16le' };

export class Buffer extends Uint8Array {
  static from(x, enc = 'utf8') {
    if (typeof x !== 'string') return x instanceof ArrayBuffer ? new Buffer(x) : new Buffer(x.buffer?.slice(x.byteOffset, x.byteOffset + x.byteLength) ?? Uint8Array.from(x).buffer);
    if (enc === 'base64') return new Buffer(Uint8Array.from(atob(x), (c) => c.charCodeAt(0)).buffer);
    if (enc === 'hex') return new Buffer(Uint8Array.from(x.match(/../g) ?? [], (h) => parseInt(h, 16)).buffer);
    return new Buffer(utf8.encode(x).buffer.slice(0));
  }
  static alloc(n) {
    return new Buffer(n);
  }
  static byteLength(s) {
    return typeof s === 'string' ? utf8.encode(s).length : s.byteLength;
  }
  static concat(list) {
    const all = new Buffer(list.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of list) (all.set(b, at), (at += b.length));
    return all;
  }
  toString(enc = 'utf8', from = 0, to = this.length) {
    const part = this.subarray(from, to);
    if (enc === 'hex') return Array.from(part, (b) => b.toString(16).padStart(2, '0')).join('');
    if (enc === 'base64') return btoa(Array.from(part, (b) => String.fromCharCode(b)).join(''));
    return new TextDecoder(DECODE[enc], { ignoreBOM: true }).decode(part);
  }
}
