// Shared BasementX helpers for the Vega provider.
//
// Site: https://basementx.pro (P-Stream-style aggregator SPA). Catalog data
// comes from TMDB; this provider reads it through the same keyless TMDB
// proxy the Kinora provider uses:
//   GET https://kinora.lol/api/browse/{movie|tv|anime}?genre=&sort=&page=
//   GET https://kinora.lol/api/search?q=<query>
//   GET https://kinora.lol/api/title/{movie|tv}/{id}
//   GET https://kinora.lol/api/season/{id}/{n}
//
// Streams use the site's "Granite" (Vidrock) source route:
//   GET https://vidrock.net/api/movie/{tmdbId}
//   GET https://vidrock.net/api/tv/{tmdbId}/{season}/{episode}
//     -> {serverName: {url: "<AES-256-GCM encrypted>", language, flag, type}}
//   GET https://sub.vdrk.site/v2/movie/{id} (or /v2/tv/{id}/{s}/{e})
//     -> [{label, file}] subtitle tracks
// Decryption is AES-256-GCM with the player bundle's static key
// (see decryptVidrockUrl below; pure JS, GCM only needs the AES forward
// cipher).
import { Post, ProviderContext } from "../types";

export const BASE = "https://basementx.pro";
const API_BASE = "https://kinora.lol";
const VIDROCK_API = "https://vidrock.net";
const VIDROCK_SUBS = "https://sub.vdrk.site";
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
/** Last-resort poster so every Post/Info image is a valid URL. */
export const NO_IMAGE = "https://placehold.co/500x750/png?text=BasementX";

/** Static AES-256 key from the vidrock player bundle (hex). */
export const VIDROCK_KEY_HEX =
  "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${API_BASE}/`,
  };
}

/** Headers for returned Stream objects (vidrock CDNs 403 without Referer). */
export function streamHeaders(): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Origin: VIDROCK_API,
    Referer: `${VIDROCK_API}/`,
  };
}

async function getTimeoutMs(providerContext: ProviderContext): Promise<number> {
  try {
    const kv: any = (providerContext as any).kvStore;
    if (kv && typeof kv.get === "function") {
      const v = await kv.get("requestTimeoutSecs");
      const n = parseInt(String(v === undefined || v === null ? "" : v), 10);
      if (!isNaN(n)) return Math.min(60, Math.max(5, n)) * 1000;
    }
  } catch (e) {
    // fall through
  }
  return 20000;
}

function buildUrl(base: string, params: Array<[string, string]>): string {
  const qs = params
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return qs ? `${base}?${qs}` : base;
}

// ---------------------------------------------------------------------------
// Catalog API (keyless TMDB proxy, shared shape with the Kinora provider)
// ---------------------------------------------------------------------------

export interface KinCard {
  id?: number | string;
  type?: string;
  title?: string;
  name?: string;
  poster?: string | null;
  backdrop?: string | null;
  year?: string | number;
  date?: string;
  rating?: number;
  [key: string]: any;
}

export async function fetchApi(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]> = [],
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${API_BASE}${path}`, params);
  const res = await axios.get(url, { headers: siteHeaders(providerContext), signal, timeout });
  return res.data || {};
}

/** Cards from /api/browse/{kind}?genre=&sort=&page= (bare array). */
export async function fetchBrowse(
  providerContext: ProviderContext,
  kind: string,
  genre: string,
  sort: string,
  page: number,
  signal?: AbortSignal,
): Promise<KinCard[]> {
  const data = await fetchApi(
    providerContext,
    `/api/browse/${kind}`,
    [
      ["genre", genre || ""],
      ["sort", sort || "popular"],
      ["year", ""],
      ["service", ""],
      ["lang", ""],
      ["page", String(Math.max(1, page || 1))],
    ],
    signal,
  );
  return Array.isArray(data) ? data : [];
}

export async function fetchSearch(
  providerContext: ProviderContext,
  q: string,
  signal?: AbortSignal,
): Promise<KinCard[]> {
  const data = await fetchApi(providerContext, "/api/search", [["q", q]], signal);
  return data && Array.isArray(data.items) ? data.items : [];
}

/** Full detail from /api/title/{type}/{id}. */
export async function fetchDetail(
  providerContext: ProviderContext,
  type: string,
  id: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchApi(providerContext, `/api/title/${type}/${id}`, [], signal);
}

/** Episodes from /api/season/{id}/{n}. */
export async function fetchSeason(
  providerContext: ProviderContext,
  id: string,
  season: number,
  signal?: AbortSignal,
): Promise<any[]> {
  const data = await fetchApi(providerContext, `/api/season/${id}/${season}`, [], signal);
  return data && Array.isArray(data.episodes) ? data.episodes : [];
}

export function tmdbImg(size: string, path: string | null | undefined): string {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
}

// ---------------------------------------------------------------------------
// Link builders / parser
// ---------------------------------------------------------------------------

export function movieLink(id: string | number): string {
  return `${BASE}/movie/${id}`;
}

export function tvLink(id: string | number): string {
  return `${BASE}/tv/${id}`;
}

export interface BxParsedLink {
  kind: "movie" | "tv" | "";
  id: string; // tmdbId
  season?: number;
  episode?: number;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

/**
 * Accepts every link shape this provider emits:
 *  https://basementx.pro/movie/27205
 *  https://basementx.pro/tv/1396?season=2&episode=3
 *  https://basementx.pro/tv/1396/2/3
 */
export function parseBxLink(link: string): BxParsedLink {
  const empty: BxParsedLink = { kind: "", id: "" };
  if (!link) return empty;
  const raw = String(link).trim();
  const s = safeDecode(raw);
  const out: BxParsedLink = { kind: "", id: "" };

  const pathPart = s.split(/[?#]/)[0];
  const parts = pathPart.split("/").filter((p) => p.length > 0);
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "movie" || parts[i] === "tv") {
      out.kind = parts[i] as "movie" | "tv";
      out.id = parts[i + 1];
      if (parts[i] === "tv" && parts[i + 2] && parts[i + 3]) {
        const sn = parseInt(parts[i + 2], 10);
        const en = parseInt(parts[i + 3], 10);
        if (!isNaN(sn)) out.season = sn;
        if (!isNaN(en)) out.episode = en;
      }
      break;
    }
  }
  if (!out.kind || !/^\d+$/.test(out.id)) return empty;

  const qSeason = s.match(/[?&]season=(\d+)/);
  const qEpisode = s.match(/[?&]episode=(\d+)/);
  if (qSeason) out.season = parseInt(qSeason[1], 10);
  if (qEpisode) out.episode = parseInt(qEpisode[1], 10);
  return out;
}

// ---------------------------------------------------------------------------
// Post builders
// ---------------------------------------------------------------------------

export function cardToPost(item: KinCard, fallbackType?: string): Post | null {
  if (!item || item.id === undefined || item.id === null) return null;
  let type = item.type === "movie" || item.type === "tv" ? item.type : fallbackType;
  if (type !== "movie" && type !== "tv") type = "movie";
  const title = String(item.title || item.name || item.id).trim();
  const poster = item.poster || item.backdrop || "";
  const post: Post = {
    title,
    link: type === "movie" ? movieLink(item.id) : tvLink(item.id),
    image: poster ? `${TMDB_IMG}${poster}` : NO_IMAGE,
  };
  const year = String(item.year || (item.date || "").slice(0, 4) || "");
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

// ---------------------------------------------------------------------------
// Vidrock streams (AES-GCM encrypted source URLs)
// ---------------------------------------------------------------------------

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64urlToBytes(input: string): number[] {
  const clean = String(input || "")
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .replace(/=+$/, "");
  const out: number[] = [];
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64_CHARS.indexOf(clean[i]);
    if (v === -1) continue;
    acc = (acc << 6) | v;
    nbits += 6;
    if (nbits >= 8) {
      nbits -= 8;
      out.push((acc >>> nbits) & 255);
    }
  }
  return out;
}

function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function utf8Decode(bytes: number[]): string {
  const td: any = (globalThis as any).TextDecoder;
  if (typeof td === "function") {
    return new td("utf-8").decode(new Uint8Array(bytes));
  }
  // Manual UTF-8 fallback.
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp = 0;
    let extra = 0;
    if (b0 < 0x80) {
      cp = b0;
    } else if ((b0 & 0xe0) === 0xc0) {
      cp = b0 & 0x1f;
      extra = 1;
    } else if ((b0 & 0xf0) === 0xe0) {
      cp = b0 & 0x0f;
      extra = 2;
    } else {
      cp = b0 & 0x07;
      extra = 3;
    }
    for (let j = 0; j < extra && i + 1 < bytes.length; j++) {
      i++;
      cp = (cp << 6) | (bytes[i] & 0x3f);
    }
    i++;
    if (cp >= 0xd800 && cp <= 0xdbff && i < bytes.length) {
      const b1 = bytes[i];
      if ((b1 & 0xc0) === 0x80) {
        i++;
        cp = 0x10000 + ((cp - 0xd800) << 10) + (b1 & 0x3f);
      }
    }
    out += String.fromCodePoint(cp);
  }
  return out;
}

// --- Pure-JS AES forward cipher (GCM decryption only needs encryption) ---

const AES_SBOX: number[] = [
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
];
const AES_RCON: number[] = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36, 0x6c, 0xd8];

/** Key expansion for AES-256 (Nk=8): returns 240 round-key bytes. */
function aes256ExpandKey(key: number[]): number[] {
  const w: number[] = new Array(240);
  for (let i = 0; i < 32; i++) w[i] = key[i];
  let rcon = 0;
  for (let i = 8; i < 60; i++) {
    let t0 = w[(i - 1) * 4];
    let t1 = w[(i - 1) * 4 + 1];
    let t2 = w[(i - 1) * 4 + 2];
    let t3 = w[(i - 1) * 4 + 3];
    if (i % 8 === 0) {
      const u0 = AES_SBOX[t1] ^ AES_RCON[rcon++];
      const u1 = AES_SBOX[t2];
      const u2 = AES_SBOX[t3];
      const u3 = AES_SBOX[t0];
      t0 = u0; t1 = u1; t2 = u2; t3 = u3;
    } else if (i % 8 === 4) {
      t0 = AES_SBOX[t0]; t1 = AES_SBOX[t1]; t2 = AES_SBOX[t2]; t3 = AES_SBOX[t3];
    }
    w[i * 4] = w[(i - 8) * 4] ^ t0;
    w[i * 4 + 1] = w[(i - 8) * 4 + 1] ^ t1;
    w[i * 4 + 2] = w[(i - 8) * 4 + 2] ^ t2;
    w[i * 4 + 3] = w[(i - 8) * 4 + 3] ^ t3;
  }
  return w;
}

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
}

/** Encrypts one 16-byte block with AES-256. State is column-major. */
function aesEncryptBlock(block: number[], w: number[]): number[] {
  const s = block.slice(0, 16);
  const addRoundKey = (round: number) => {
    for (let i = 0; i < 16; i++) s[i] ^= w[round * 16 + i];
  };
  const subShift = () => {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    // ShiftRows (state index = row + 4*col): row r rotates left by r.
    let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
  };
  const mixColumns = () => {
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
      const x0 = xtime(a0), x1 = xtime(a1), x2 = xtime(a2), x3 = xtime(a3);
      s[i] = x0 ^ (x1 ^ a1) ^ a2 ^ a3;
      s[i + 1] = a0 ^ x1 ^ (x2 ^ a2) ^ a3;
      s[i + 2] = a0 ^ a1 ^ x2 ^ (x3 ^ a3);
      s[i + 3] = (x0 ^ a0) ^ a1 ^ a2 ^ x3;
    }
  };
  addRoundKey(0);
  for (let round = 1; round < 14; round++) {
    subShift();
    mixColumns();
    addRoundKey(round);
  }
  subShift();
  addRoundKey(14);
  return s;
}

/** GF(2^128) multiplication per GCM spec (bit-reflected convention). */
function ghashMul(x: number[], y: number[]): number[] {
  const z = new Array(16).fill(0);
  const v = y.slice(0, 16);
  for (let i = 0; i < 16; i++) {
    for (let b = 7; b >= 0; b--) {
      if ((x[i] >> b) & 1) {
        for (let j = 0; j < 16; j++) z[j] ^= v[j];
      }
      const lsb = v[15] & 1;
      for (let j = 15; j > 0; j--) {
        v[j] = ((v[j] >> 1) | ((v[j - 1] & 1) << 7)) & 0xff;
      }
      v[0] = (v[0] >> 1) & 0xff;
      if (lsb) v[0] ^= 0xe1;
    }
  }
  return z;
}

function xor16(a: number[], b: number[]): number[] {
  const o = new Array(16);
  for (let i = 0; i < 16; i++) o[i] = a[i] ^ b[i];
  return o;
}

function aesGcmDecrypt(raw: number[], keyBytes: number[]): number[] {
  if (raw.length < 28) throw new Error("gcm: ciphertext too short");
  const iv = raw.slice(0, 12);
  const tag = raw.slice(raw.length - 16);
  const ct = raw.slice(12, raw.length - 16);

  const w = aes256ExpandKey(keyBytes);
  const H = aesEncryptBlock(new Array(16).fill(0), w);

  // Tag check: S = GHASH_H(ct padded || [0]_64 || [len(ct)*8]_64), T = S xor E(K,J0)
  let y = new Array(16).fill(0);
  for (let off = 0; off < ct.length; off += 16) {
    const block = new Array(16).fill(0);
    for (let i = 0; i < 16 && off + i < ct.length; i++) block[i] = ct[off + i];
    y = ghashMul(xor16(y, block), H);
  }
  const lenBlock = new Array(16).fill(0);
  let bl = ct.length * 8;
  for (let i = 15; i >= 8; i--) {
    lenBlock[i] = bl % 256;
    bl = Math.floor(bl / 256);
  }
  y = ghashMul(xor16(y, lenBlock), H);
  const j0 = iv.concat([0, 0, 0, 1]);
  const ej0 = aesEncryptBlock(j0, w);
  for (let i = 0; i < 16; i++) {
    if ((y[i] ^ ej0[i]) !== tag[i]) throw new Error("gcm: tag mismatch");
  }

  // CTR decryption starting at inc32(J0).
  const plain: number[] = new Array(ct.length);
  const counter = j0.slice(0, 16);
  for (let off = 0; off < ct.length; off += 16) {
    // inc32
    for (let i = 15; i >= 12; i--) {
      counter[i] = (counter[i] + 1) & 0xff;
      if (counter[i] !== 0) break;
    }
    const ks = aesEncryptBlock(counter, w);
    const n = Math.min(16, ct.length - off);
    for (let i = 0; i < n; i++) plain[off + i] = ct[off + i] ^ ks[i];
  }
  return plain;
}

/**
 * Decrypts a vidrock source URL: base64url(iv(12) || ct || tag(16)),
 * AES-256-GCM with the static player key. Throws on tag mismatch.
 */
export function decryptVidrockUrl(encB64url: string): string {
  return utf8Decode(aesGcmDecrypt(b64urlToBytes(encB64url), hexToBytes(VIDROCK_KEY_HEX)));
}

export interface VidrockEntry {
  name: string;
  url: string; // decrypted
  language: string;
  type: string;
}

/** Fetches + decrypts all filled vidrock server entries for a title. */
export async function fetchVidrockEntries(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<VidrockEntry[]> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const path =
    kind === "movie" ? `/api/movie/${id}` : `/api/tv/${id}/${season}/${episode}`;
  const res = await axios.get(`${VIDROCK_API}${path}`, {
    headers: { "User-Agent": BROWSER_UA, Origin: VIDROCK_API, Referer: `${VIDROCK_API}/` },
    signal,
    timeout,
  });
  const data = res.data || {};
  const out: VidrockEntry[] = [];
  for (const name of Object.keys(data)) {
    const v = data[name];
    if (!v || typeof v !== "object" || !v.url) continue;
    try {
      const url = decryptVidrockUrl(String(v.url));
      if (url) {
        out.push({
          name,
          url,
          language: String(v.language || ""),
          type: String(v.type || ""),
        });
      }
    } catch (e) {
      // skip undecryptable entries
    }
  }
  return out;
}

export interface VidrockSubtitle {
  label: string;
  file: string;
}

/** Subtitle tracks from sub.vdrk.site (best effort). */
export async function fetchVidrockSubtitles(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<VidrockSubtitle[]> {
  const { axios } = providerContext;
  const path =
    kind === "movie" ? `/v2/movie/${id}` : `/v2/tv/${id}/${season}/${episode}`;
  try {
    const res = await axios.get(`${VIDROCK_SUBS}${path}`, {
      headers: { "User-Agent": BROWSER_UA, Referer: `${VIDROCK_API}/` },
      signal,
      timeout: 15000,
    });
    const data = res.data;
    if (!Array.isArray(data)) return [];
    return data
      .filter((s: any) => s && s.file)
      .map((s: any) => ({ label: String(s.label || ""), file: String(s.file) }));
  } catch (e) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

/** Map a pixel height to the standard quality bucket used in settings. */
export function bucketForHeight(h: number | undefined): string {
  if (!h) return "auto";
  if (h >= 1600) return "2160";
  if (h >= 900) return "1080";
  if (h >= 600) return "720";
  if (h >= 400) return "480";
  if (h >= 300) return "360";
  return "240";
}

/** Leading number from labels like "1080p", "1080p - SUB", "4K". */
export function qualityHeight(quality: string | undefined): number | undefined {
  const s = String(quality || "").toLowerCase();
  if (s.indexOf("4k") !== -1) return 2160;
  const m = s.match(/(\d{3,4})/);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return isNaN(n) ? undefined : n;
}

/** Detect the stream kind from a URL. */
export function streamKind(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.indexOf(".mpd") !== -1 || u.indexOf("manifest.mpd") !== -1) return "mpd";
  if (u.indexOf(".m3u8") !== -1 || u.indexOf("/hls") !== -1 || u.indexOf("playlist") !== -1) return "m3u8";
  if (u.indexOf(".mkv") !== -1) return "mkv";
  if (u.indexOf(".webm") !== -1) return "webm";
  return "mp4";
}

const LANG_NAMES: Record<string, string> = {
  eng: "English",
  en: "English",
  hin: "Hindi",
  hi: "Hindi",
  tam: "Tamil",
  ta: "Tamil",
  tel: "Telugu",
  te: "Telugu",
  ben: "Bengali",
  bn: "Bengali",
  mar: "Marathi",
  mal: "Malayalam",
  kan: "Kannada",
  pan: "Punjabi",
  urd: "Urdu",
  spa: "Spanish",
  es: "Spanish",
  fra: "French",
  fr: "French",
  ara: "Arabic",
  und: "Unknown",
};

export function languageName(code: string): string {
  const c = String(code || "").toLowerCase();
  return LANG_NAMES[c] || (code ? String(code) : "Unknown");
}


// ---------------------------------------------------------------------------
// Fallback resolvers (used only when Vidrock yields no streams)
// ---------------------------------------------------------------------------

const VIDNEST_KEY_B64 =
  "A7kP9mQeXU2BWcD4fRZV+Sg8yN0/M5tLbC1HJQwYe6pOKFaE3vTnPZsRuYdVmLq2";
const VIDNEST_INSTANCES = ["hollymoviehd", "allmovies"];
const VIDNEST_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** Decrypts vidnest `data`: base64(iv(12) || ct || tag(16)), AES-256-GCM. */
export function decryptVidnestData(b64: string): string {
  const raw = b64urlToBytes(b64);
  const key = b64urlToBytes(VIDNEST_KEY_B64).slice(0, 32);
  return utf8Decode(aesGcmDecrypt(raw, key));
}

export interface FallbackSource {
  url: string;
  quality?: string;
  type?: string;
}

export interface FallbackSubtitle {
  label: string;
  file: string;
}

export interface FallbackResult {
  server: string;
  sources: FallbackSource[];
  subtitles: FallbackSubtitle[];
}

function toFallbackSubs(list: any): FallbackSubtitle[] {
  const out: FallbackSubtitle[] = [];
  if (!Array.isArray(list)) return out;
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const file = String(s.url || s.file || s.src || "");
    if (!file) continue;
    out.push({
      label: String(s.language || s.lang || s.label || s.name || "Unknown"),
      file,
    });
  }
  return out;
}

function toFallbackSources(list: any): FallbackSource[] {
  const out: FallbackSource[] = [];
  if (!Array.isArray(list)) return out;
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const url = String(s.url || s.playlist || s.file || "");
    if (!url) continue;
    out.push({
      url,
      quality: s.quality ? String(s.quality) : undefined,
      type: s.type ? String(s.type) : undefined,
    });
  }
  return out;
}

/** Vidnest encrypted-sources API (same backend the site's scraper uses). */
export async function fetchVidnestStreams(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<FallbackResult | null> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  for (const inst of VIDNEST_INSTANCES) {
    try {
      const path =
        kind === "movie"
          ? `/${inst}/movie/${id}`
          : `/${inst}/tv/${id}/${season}/${episode}`;
      const res = await axios.get(`https://second.vidnest.fun${path}`, {
        headers: { "User-Agent": VIDNEST_UA },
        signal,
        timeout,
      });
      const data = (res.data || {}).data;
      if (!data) continue;
      const parsed = JSON.parse(decryptVidnestData(String(data)));
      const sources = toFallbackSources(parsed.sources || parsed.streams);
      if (!sources.length) continue;
      return {
        server: `Vidnest ${inst}`,
        sources,
        subtitles: toFallbackSubs(parsed.subtitles || parsed.captions),
      };
    } catch (e) {
      // try next instance
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pure-JS SHA-256 / HMAC-SHA256 (the app sandbox has no crypto.subtle)
// ---------------------------------------------------------------------------

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Encode(s: string): number[] {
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
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return out;
}

function sha256Bytes(data: number[]): number[] {
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const bitLenLo = (data.length << 3) >>> 0;
  const bitLenHi = Math.floor(data.length / 0x20000000) >>> 0;
  const padded = data.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  padded.push(
    (bitLenHi >>> 24) & 255, (bitLenHi >>> 16) & 255, (bitLenHi >>> 8) & 255, bitLenHi & 255,
    (bitLenLo >>> 24) & 255, (bitLenLo >>> 16) & 255, (bitLenLo >>> 8) & 255, bitLenLo & 255,
  );
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const w = new Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        (padded[off + i * 4] << 24) |
        (padded[off + i * 4 + 1] << 16) |
        (padded[off + i * 4 + 2] << 8) |
        padded[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const out: number[] = [];
  for (const h of [h0, h1, h2, h3, h4, h5, h6, h7]) {
    out.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  }
  return out;
}

function hmacSha256Hex(key: number[], msg: number[]): string {
  let k = key.slice();
  if (k.length > 64) k = sha256Bytes(k);
  while (k.length < 64) k.push(0);
  const ipad = k.map((b) => b ^ 0x36);
  const opad = k.map((b) => b ^ 0x5c);
  const inner = sha256Bytes(ipad.concat(msg));
  const mac = sha256Bytes(opad.concat(inner));
  return mac.map((b) => ("0" + b.toString(16)).slice(-2)).join("");
}

// ---------------------------------------------------------------------------
// Cereza signed API (the site's own backend route)
// ---------------------------------------------------------------------------

const CEREZA_API = "https://api.basementx.pro";
const CEREZA_KEY =
  "58dfe154c6c7a8706723e72050906bd8a1d28e60a846659410cb4ea79facb359";
const CEREZA_SERVERS = ["Nova", "Astra", "Orbit", "Prism", "Eclipse", "Solstice"];

function cerezaHeaders(method: string, path: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = hmacSha256Hex(
    utf8Encode(CEREZA_KEY),
    utf8Encode(`${ts}:${method}:${path}`),
  );
  return {
    Accept: "application/json",
    "X-API-Key": CEREZA_KEY,
    "X-Timestamp": ts,
    "X-Signature": sig,
  };
}

/** Cereza signed API: first server (Nova..Solstice) that yields sources. */
export async function fetchCerezaStreams(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<FallbackResult | null> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const path =
    kind === "movie" ? `/api/movie/${id}` : `/api/tv/${id}/${season}/${episode}`;
  for (const server of CEREZA_SERVERS) {
    try {
      const res = await axios.get(
        `${CEREZA_API}${path}?api=cereza&server=${encodeURIComponent(server)}`,
        { headers: cerezaHeaders("GET", path), signal, timeout },
      );
      const body = res.data || {};
      if (body.success === false) continue;
      const sources = toFallbackSources(body.sources);
      if (!sources.length) continue;
      return {
        server: `Cereza ${server}`,
        sources,
        subtitles: toFallbackSubs(body.subtitles || body.captions),
      };
    } catch (e) {
      // try next server
    }
  }
  return null;
}
