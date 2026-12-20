// Pure-TypeScript MD5 + AES-256-CBC + OpenSSL EVP_BytesToKey (no Node crypto in sandbox).
// Replicates CryptoJS behaviour used by the vidstuck.cc player:
//  - stfu:      AES.encrypt(json, PASSPHRASE)  -> base64 "Salted__" blob
//  - link v3_:  base64( IV(16) || AES-256-CBC(rawKey32, PKCS7) ) with prefix "v3_"
//  - link legacy: AES.encrypt(url, LINK_KEY)   -> base64 "Salted__" blob

function gfMul(a: number, b: number): number {
  let r = 0;
  while (b) {
    if (b & 1) r ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return r;
}

const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
(function initSbox() {
  const rotl8 = (x: number, c: number) => ((x << c) | (x >>> (8 - c))) & 0xff;
  for (let i = 0; i < 256; i++) {
    let inv = 0;
    if (i !== 0) {
      let r = 1;
      let base = i;
      let e = 254;
      while (e) {
        if (e & 1) r = gfMul(r, base);
        base = gfMul(base, base);
        e >>= 1;
      }
      inv = r;
    }
    const s = (inv ^ rotl8(inv, 1) ^ rotl8(inv, 2) ^ rotl8(inv, 3) ^ rotl8(inv, 4) ^ 0x63) & 0xff;
    SBOX[i] = s;
    INV_SBOX[s] = i;
  }
})();

const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K: number[] = [];
for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;

export function md5(input: Uint8Array): Uint8Array {
  const bitLenLo = (input.length * 8) >>> 0;
  const bitLenHi = Math.floor(input.length / 536870912) >>> 0;
  const paddedLen = (((input.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[input.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenLo, true);
  dv.setUint32(paddedLen - 4, bitLenHi, true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);
  const rotl = (x: number, c: number) => (x << c) | (x >>> (32 - c));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl(F, MD5_S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return out;
}

function aesKeyExpansion(key: Uint8Array) {
  const Nk = key.length / 4;
  const Nr = Nk + 6;
  const w = new Uint8Array(16 * (Nr + 1));
  w.set(key);
  let rcon = 1;
  const temp = new Uint8Array(4);
  for (let i = Nk; i < 4 * (Nr + 1); i++) {
    temp.set(w.subarray((i - 1) * 4, i * 4));
    if (i % Nk === 0) {
      const t = temp[0];
      temp[0] = SBOX[temp[1]] ^ rcon;
      temp[1] = SBOX[temp[2]];
      temp[2] = SBOX[temp[3]];
      temp[3] = SBOX[t];
      rcon = gfMul(rcon, 2);
    } else if (Nk > 6 && i % Nk === 4) {
      for (let j = 0; j < 4; j++) temp[j] = SBOX[temp[j]];
    }
    for (let j = 0; j < 4; j++) w[i * 4 + j] = w[(i - Nk) * 4 + j] ^ temp[j];
  }
  return { w, Nr };
}

function aesCryptBlock(input: Uint8Array, exp: { w: Uint8Array; Nr: number }, decrypt: boolean): Uint8Array {
  const { w, Nr } = exp;
  const st = new Uint8Array(16);
  st.set(input);
  const addKey = (round: number) => {
    for (let i = 0; i < 16; i++) st[i] ^= w[round * 16 + i];
  };
  const sub = (box: Uint8Array) => {
    for (let i = 0; i < 16; i++) st[i] = box[st[i]];
  };
  const shiftRows = (inv: boolean) => {
    const t = new Uint8Array(st);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const srcC = inv ? (c - r + 4) % 4 : (c + r) % 4;
        st[r + 4 * c] = t[r + 4 * srcC];
      }
    }
  };
  const mixCol = (inv: boolean) => {
    for (let c = 0; c < 4; c++) {
      const i = 4 * c;
      const a0 = st[i];
      const a1 = st[i + 1];
      const a2 = st[i + 2];
      const a3 = st[i + 3];
      if (!inv) {
        st[i] = gfMul(a0, 2) ^ gfMul(a1, 3) ^ a2 ^ a3;
        st[i + 1] = a0 ^ gfMul(a1, 2) ^ gfMul(a2, 3) ^ a3;
        st[i + 2] = a0 ^ a1 ^ gfMul(a2, 2) ^ gfMul(a3, 3);
        st[i + 3] = gfMul(a0, 3) ^ a1 ^ a2 ^ gfMul(a3, 2);
      } else {
        st[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        st[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        st[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        st[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
      }
    }
  };
  if (!decrypt) {
    addKey(0);
    for (let r = 1; r < Nr; r++) {
      sub(SBOX);
      shiftRows(false);
      mixCol(false);
      addKey(r);
    }
    sub(SBOX);
    shiftRows(false);
    addKey(Nr);
  } else {
    addKey(Nr);
    for (let r = Nr - 1; r >= 1; r--) {
      shiftRows(true);
      sub(INV_SBOX);
      addKey(r);
      mixCol(true);
    }
    shiftRows(true);
    sub(INV_SBOX);
    addKey(0);
  }
  return st;
}

export function aesCbcEncrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const exp = aesKeyExpansion(key);
  const padLen = 16 - (data.length % 16);
  const padded = new Uint8Array(data.length + padLen);
  padded.set(data);
  for (let i = data.length; i < padded.length; i++) padded[i] = padLen;
  const out = new Uint8Array(padded.length);
  let prev: Uint8Array = iv;
  for (let off = 0; off < padded.length; off += 16) {
    const block = new Uint8Array(16);
    for (let i = 0; i < 16; i++) block[i] = padded[off + i] ^ prev[i];
    const enc = aesCryptBlock(block, exp, false);
    out.set(enc, off);
    prev = enc;
  }
  return out;
}

export function aesCbcDecrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array {
  const exp = aesKeyExpansion(key);
  const out = new Uint8Array(data.length);
  let prev: Uint8Array = iv;
  for (let off = 0; off < data.length; off += 16) {
    const block = data.subarray(off, off + 16);
    const dec = aesCryptBlock(block, exp, true);
    for (let i = 0; i < 16; i++) out[off + i] = dec[i] ^ prev[i];
    prev = block;
  }
  const padLen = out[out.length - 1];
  if (padLen < 1 || padLen > 16) throw new Error('bad padding');
  return out.slice(0, out.length - padLen);
}

function evpBytesToKey(passBytes: Uint8Array, salt: Uint8Array, keyLen: number, ivLen: number) {
  let derived = new Uint8Array(0);
  let prev = new Uint8Array(0);
  while (derived.length < keyLen + ivLen) {
    const input = new Uint8Array(prev.length + passBytes.length + salt.length);
    input.set(prev);
    input.set(passBytes, prev.length);
    input.set(salt, prev.length + passBytes.length);
    prev = md5(input);
    const nd = new Uint8Array(derived.length + prev.length);
    nd.set(derived);
    nd.set(prev, derived.length);
    derived = nd;
  }
  return { key: derived.slice(0, keyLen), iv: derived.slice(keyLen, keyLen + ivLen) };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function b64encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

export function b64decode(str: string): Uint8Array {
  const clean = String(str).replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+$/, '');
  const bytes: number[] = [];
  let acc = 0;
  let accBits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    accBits += 6;
    if (accBits >= 8) {
      accBits -= 8;
      bytes.push((acc >> accBits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

export function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if (b0 >= 0xc0 && b0 < 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
      i += 2;
    } else if (b0 >= 0xe0 && b0 < 0xf0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f));
      i += 3;
    } else if (b0 >= 0xf0 && i + 3 < bytes.length) {
      const cp = ((b0 & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
      out += String.fromCharCode(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
      i += 4;
    } else {
      out += String.fromCharCode(b0);
      i += 1;
    }
  }
  return out;
}

export function aesEncryptPassphrase(plainStr: string, passphrase: string): string {
  const salt = new Uint8Array(8);
  for (let i = 0; i < 8; i++) salt[i] = Math.floor(Math.random() * 256);
  const { key, iv } = evpBytesToKey(utf8Encode(passphrase), salt, 32, 16);
  const ct = aesCbcEncrypt(utf8Encode(plainStr), key, iv);
  const full = new Uint8Array(16 + ct.length);
  full.set(utf8Encode('Salted__'));
  full.set(salt, 8);
  full.set(ct, 16);
  return b64encode(full);
}

export function aesDecryptPassphrase(b64: string, passphrase: string): string {
  const raw = b64decode(b64);
  const salt = raw.subarray(8, 16);
  const ct = raw.subarray(16);
  const { key, iv } = evpBytesToKey(utf8Encode(passphrase), salt, 32, 16);
  return utf8Decode(aesCbcDecrypt(ct, key, iv));
}

// Decodes a vidstuck "link" value: v3_ (IV-prefixed, raw key) or legacy passphrase blob.
export function decryptLink(link: string, linkKey: string): string {
  if (!link.startsWith('v3_')) return aesDecryptPassphrase(link, linkKey);
  const raw = b64decode(link.slice(3));
  const iv = raw.subarray(0, 16);
  const ct = raw.subarray(16);
  return utf8Decode(aesCbcDecrypt(ct, utf8Encode(linkKey), iv));
}
