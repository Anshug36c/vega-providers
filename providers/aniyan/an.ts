// Shared Aniyan helpers for the Vega provider.
//
// Site: https://aniyan.to (anime catalog; server-rendered pages + JSON at
// /data/*, same-origin, unauthenticated):
//   GET /data/home                          {lists:{spotlight,latest_episode,
//                                            trending,top_day,...}, anime:[...]}
//   GET /data/anime?slug=<slug>             {anime:[{...,chapters:[...]}]}
//   GET /data/browse?genre=<slug>&page=n    {anime,ids,page,per,has_more,total}
//   GET /data/browse?view=search&keyword=q  search (paginated)
//   GET /data/servers?chapter=<chapterId>   {s_id, servers:{sub:[{name,link}],
//                                            dub:[...]}} — megaplay embeds
// Streams: each server link is a megaplay.buzz embed page; its data-id
// feeds GET https://megaplay.buzz/stream/getSources?id=<id>&platform=OTHER
// &st=other[&s=bcdn] → {enc, tracks, intro, outro}. `enc` is AES-256-CBC
// (base64url) of {"file": "<master.m3u8>"}; the file URL then gets
// ?t=sub|dub plus an HMAC CDN token when its path has two 32-hex segments.
// AES + SHA-256/HMAC are implemented below in pure JS (the provider
// sandbox has no WebCrypto guarantee) — ported from megaplay's player.
import { Post, ProviderContext } from "../types";

export const BASE = "https://aniyan.to";
const MEGA = "https://megaplay.buzz";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Aniyan";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const SOURCE_ENC_KEY = "i?LMTAx0Q6,:}50U";
const SOURCE_ENC_IV = "W0;27ToaUpl_P%'c";
const CDN_TOKEN_SECRET = "MpCdnT0k3n!9f2K#xQ7vL5mR8wN1pY4s";
const CDN_TOKEN_TTL_SEC = 90;

function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  const h = { ...(providerContext.commonHeaders || {}) };
  if (!h["User-Agent"] && !h["user-agent"]) h["User-Agent"] = BROWSER_UA;
  return h;
}

export function megaHeaders(referer?: string): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    ...(referer ? { Referer: referer } : {}),
  };
}

/** Headers for returned Stream objects (megaplay CDN). */
export function streamHeaders(): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Referer: `${MEGA}/`,
    Origin: MEGA,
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
// /data/* JSON API
// ---------------------------------------------------------------------------

export interface AniCard {
  id?: number | string;
  slug?: string;
  title?: string;
  alternative?: string;
  poster?: string;
  background_image?: string;
  score?: number | string;
  type?: string;
  year?: number | string;
  genres?: Array<{ slug?: string; name?: string }>;
  [key: string]: any;
}

export async function fetchData(
  providerContext: ProviderContext,
  name: string,
  params: Array<[string, string]> = [],
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${BASE}/data/${name}`, params);
  const res = await axios.get(url, {
    headers: { ...siteHeaders(providerContext), Accept: "application/json" },
    signal,
    timeout,
  });
  return res.data || {};
}

export interface AniChapter {
  id?: number | string;
  chapter_number?: string | number;
  title?: string;
  s_id?: number | string;
  mal_id?: number | string;
  updated_at?: number | string;
  is_sub?: number;
  is_dub?: number;
  [key: string]: any;
}

export async function fetchAnimeDetail(
  providerContext: ProviderContext,
  slug: string,
  signal?: AbortSignal,
): Promise<any | null> {
  const data = await fetchData(providerContext, "anime", [["slug", slug]], signal);
  const arr = data && Array.isArray(data.anime) ? data.anime : [];
  return arr.length ? arr[0] : null;
}

let homeCache: Promise<any> | null = null;

export function fetchHome(providerContext: ProviderContext, signal?: AbortSignal): Promise<any> {
  if (!homeCache) {
    homeCache = fetchData(providerContext, "home", [], signal).catch((e) => {
      homeCache = null;
      throw e;
    });
  }
  return homeCache;
}

// ---------------------------------------------------------------------------
// Links / posts
// ---------------------------------------------------------------------------

export function decodeEntities(s: string): string {
  return String(s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#34;/g, '"')
    .replace(/&#(\d+);/g, (_m, n) => {
      const cp = parseInt(n, 10);
      return isNaN(cp) ? _m : String.fromCodePoint(cp);
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => {
      const cp = parseInt(n, 16);
      return isNaN(cp) ? _m : String.fromCodePoint(cp);
    });
}

export function animeLink(slug: string): string {
  return `${BASE}/anime/${slug}`;
}

export interface AniParsedLink {
  slug: string;
  chapterId?: string;
  episode?: number;
}

export function parseAniLink(link: string): AniParsedLink {
  const out: AniParsedLink = { slug: "" };
  if (!link) return out;
  const raw = String(link).trim();
  const m = raw.match(/\/anime\/([^/?#]+)/);
  if (m) {
    try {
      out.slug = decodeURIComponent(m[1]);
    } catch (e) {
      out.slug = m[1];
    }
  }
  if (!out.slug) {
    // Bare slug fallback.
    const bare = raw.split(/[?#]/)[0].split("/").filter((p) => p.length > 0).pop() || "";
    if (/^[a-z0-9][a-z0-9-]*$/i.test(bare)) out.slug = bare;
  }
  const ch = raw.match(/[?&]chapter=(\d+)/);
  if (ch) out.chapterId = ch[1];
  const ep = raw.match(/[?&]ep=(\d+(?:\.\d+)?)/);
  if (ep) out.episode = parseFloat(ep[1]);
  return out;
}

export function cardToPost(item: AniCard): Post | null {
  if (!item || !item.slug) return null;
  const title = decodeEntities(String(item.title || item.alternative || item.slug)).trim();
  const image =
    (item.poster ? String(item.poster) : "") ||
    (item.background_image ? String(item.background_image) : "") ||
    NO_IMAGE;
  const post: Post = { title, link: animeLink(String(item.slug)), image };
  const year = String(item.year || "").slice(0, 4);
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

export function cardsToPosts(items: AniCard[]): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    const post = cardToPost(item);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

// ---------------------------------------------------------------------------
// Megaplay stream resolution
// ---------------------------------------------------------------------------

export interface MegaServerEntry {
  name?: string;
  link?: string;
  [key: string]: any;
}

export async function fetchServers(
  providerContext: ProviderContext,
  chapterId: string,
  signal?: AbortSignal,
): Promise<{ sub: MegaServerEntry[]; dub: MegaServerEntry[] }> {
  const data = await fetchData(providerContext, "servers", [["chapter", chapterId]], signal);
  const servers = (data && data.servers) || {};
  return {
    sub: Array.isArray(servers.sub) ? servers.sub : [],
    dub: Array.isArray(servers.dub) ? servers.dub : [],
  };
}

export interface MegaSources {
  file: string;
  tracks: Array<{ file?: string; label?: string; kind?: string; language?: string }>;
  intro?: { start?: number; end?: number } | null;
  outro?: { start?: number; end?: number } | null;
}

export async function fetchMegaSources(
  providerContext: ProviderContext,
  embedLink: string,
  bucket: string,
  signal?: AbortSignal,
): Promise<MegaSources | null> {
  const { axios } = providerContext;
  const timeout = 20000;
  try {
    // 1) Embed page → data-id (episodeId for getSources).
    const pageRes = await axios.get(embedLink, {
      headers: megaHeaders(`${BASE}/`),
      signal,
      timeout,
      responseType: "text",
    });
    const html = typeof pageRes.data === "string" ? pageRes.data : "";
    const m =
      html.match(/id="megaplay-player"[^>]*data-id="(\d+)"/) || html.match(/data-id="(\d+)"/);
    if (!m) return null;
    const episodeId = m[1];

    // 2) getSources (mirror the page's ?s= rewrite for bcdn/tcdn variants).
    let url = `${MEGA}/stream/getSources?id=${encodeURIComponent(episodeId)}&platform=OTHER&st=other`;
    const sParam = (String(embedLink).match(/[?&]s=([a-z0-9_-]+)/i) || [])[1];
    if (sParam) url += `&s=${encodeURIComponent(sParam)}`;
    const res = await axios.get(url, {
      headers: megaHeaders(embedLink),
      signal,
      timeout,
      responseType: "json",
    });
    const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data || {};
    if (!data) return null;

    const tracks: MegaSources["tracks"] = Array.isArray(data.tracks) ? data.tracks : [];

    let file = "";
    if (typeof data.enc === "string" && data.enc) {
      const plain = decryptSourcesEnc(data.enc);
      const parsed = plain ? JSON.parse(plain) : null;
      file = parsed && typeof parsed.file === "string" ? parsed.file : "";
    } else if (Array.isArray(data.sources) && data.sources.length) {
      const first = data.sources[0];
      file = first && typeof first.file === "string" ? first.file : "";
    }
    if (!file) return null;

    return { file: attachCdnToken(file, bucket), tracks, intro: data.intro || null, outro: data.outro || null };
  } catch (e) {
    return null;
  }
}

/** Mirror megaplay's withAudioType + maybeAttachCdnToken. */
export function attachCdnToken(file: string, bucket: string): string {
  let url = String(file || "");
  const t = bucket === "dub" ? "dub" : "sub";
  if (/\/master\.m3u8(?:\?|$)/i.test(url) && !/[?&]t=/.test(url)) {
    url += (url.indexOf("?") >= 0 ? "&" : "?") + "t=" + encodeURIComponent(t);
  }
  if (/[?&]token=/.test(url)) return url;
  const m = url.match(/\/([a-f0-9]{32})\/([a-f0-9]{32})\//i);
  if (!m) return url;
  const pathKey = m[1].toLowerCase() + "/" + m[2].toLowerCase();
  const exp = Math.floor(Date.now() / 1000) + CDN_TOKEN_TTL_SEC;
  const msg = String(exp) + "|" + pathKey;
  const sig = hmacSha256(CDN_TOKEN_SECRET, msg);
  const token = b64urlEncode(utf8Encode(msg)) + "." + b64urlEncode(sig);
  return url + (url.indexOf("?") >= 0 ? "&" : "?") + "token=" + encodeURIComponent(token);
}

// ---------------------------------------------------------------------------
// Byte / codec helpers (pure JS)
// ---------------------------------------------------------------------------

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
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

function utf8Decode(bytes: number[]): string {
  const td: any = (globalThis as any).TextDecoder;
  if (typeof td === "function") {
    return new td("utf-8").decode(new Uint8Array(bytes));
  }
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp = 0;
    let extra = 0;
    if (b0 < 0x80) cp = b0;
    else if ((b0 & 0xe0) === 0xc0) { cp = b0 & 0x1f; extra = 1; }
    else if ((b0 & 0xf0) === 0xe0) { cp = b0 & 0x0f; extra = 2; }
    else { cp = b0 & 0x07; extra = 3; }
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

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64urlToBytes(input: string): number[] {
  const clean = String(input || "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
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

function b64urlEncode(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[(b0 >> 2) & 63];
    out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64_CHARS[b2 & 63];
  }
  return out.replace(/\+/g, "-").replace(/\//g, "_");
}

function padKeyBytes(str: string, len: number): number[] {
  const bytes = utf8Encode(str);
  const out: number[] = new Array(len).fill(0);
  for (let i = 0; i < Math.min(len, bytes.length); i++) out[i] = bytes[i];
  return out;
}

// ---------------------------------------------------------------------------
// AES-256-CBC decrypt (pure JS; S-box generated algorithmically)
// ---------------------------------------------------------------------------

function gfMul(a0: number, b0: number): number {
  let a = a0;
  let b = b0;
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

function gfPow(a0: number, e0: number): number {
  let a = a0;
  let e = e0;
  let r = 1;
  while (e > 0) {
    if (e & 1) r = gfMul(r, a);
    a = gfMul(a, a);
    e >>= 1;
  }
  return r;
}

const AES_SBOX: number[] = (() => {
  const sbox: number[] = new Array(256).fill(0);
  for (let i = 0; i < 256; i++) {
    const inv = i === 0 ? 0 : gfPow(i, 254);
    let s = inv;
    s ^= ((inv << 1) | (inv >>> 7)) & 0xff;
    s ^= ((inv << 2) | (inv >>> 6)) & 0xff;
    s ^= ((inv << 3) | (inv >>> 5)) & 0xff;
    s ^= ((inv << 4) | (inv >>> 4)) & 0xff;
    sbox[i] = (s ^ 0x63) & 0xff;
  }
  return sbox;
})();

const AES_INV_SBOX: number[] = (() => {
  const inv = new Array(256).fill(0);
  for (let i = 0; i < 256; i++) inv[AES_SBOX[i]] = i;
  return inv;
})();

const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function aes256RoundKeys(key: number[]): number[][] {
  const Nk = 8;
  const Nr = 14;
  const w: number[][] = [];
  for (let i = 0; i < Nk; i++) w.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
  for (let i = Nk; i < 4 * (Nr + 1); i++) {
    let t = w[i - 1].slice();
    if (i % Nk === 0) {
      t = [AES_SBOX[t[1]] ^ AES_RCON[i / Nk - 1], AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]];
    } else if (i % Nk === 4) {
      t = t.map((x) => AES_SBOX[x]);
    }
    const prev = w[i - Nk];
    w.push([prev[0] ^ t[0], prev[1] ^ t[1], prev[2] ^ t[2], prev[3] ^ t[3]]);
  }
  const rks: number[][] = [];
  for (let r = 0; r <= Nr; r++) {
    const rk: number[] = [];
    for (let c = 0; c < 4; c++) {
      const word = w[4 * r + c];
      rk.push(word[0], word[1], word[2], word[3]);
    }
    rks.push(rk);
  }
  return rks;
}

function aesDecryptBlock(input: number[], rks: number[][]): number[] {
  const state = input.slice();
  const addRK = (round: number) => {
    const rk = rks[round];
    for (let i = 0; i < 16; i++) state[i] ^= rk[i];
  };
  const invSub = () => {
    for (let i = 0; i < 16; i++) state[i] = AES_INV_SBOX[state[i]];
  };
  const invShift = () => {
    const s = state.slice();
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 4; c++) state[r + 4 * c] = s[r + 4 * ((c - r + 4) % 4)];
  };
  const invMix = () => {
    for (let c = 0; c < 4; c++) {
      const i = 4 * c;
      const a0 = state[i];
      const a1 = state[i + 1];
      const a2 = state[i + 2];
      const a3 = state[i + 3];
      state[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
      state[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
      state[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
      state[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
  };
  addRK(14);
  for (let round = 13; round >= 1; round--) {
    invShift();
    invSub();
    addRK(round);
    invMix();
  }
  invShift();
  invSub();
  addRK(0);
  return state;
}

function aesCbcDecrypt(data: number[], key: number[], iv: number[]): number[] {
  const rks = aes256RoundKeys(key);
  const out: number[] = [];
  let prev = iv.slice();
  for (let off = 0; off + 16 <= data.length; off += 16) {
    const block = data.slice(off, off + 16);
    const dec = aesDecryptBlock(block, rks);
    for (let i = 0; i < 16; i++) out.push(dec[i] ^ prev[i]);
    prev = block;
  }
  // Strip PKCS#7 padding.
  if (out.length) {
    const pad = out[out.length - 1];
    if (pad >= 1 && pad <= 16 && pad <= out.length) {
      let ok = true;
      for (let i = 0; i < pad; i++) if (out[out.length - 1 - i] !== pad) ok = false;
      if (ok) out.length -= pad;
    }
  }
  return out;
}

/** Decrypts megaplay's `enc` payload to its JSON string. Throws on failure. */
export function decryptSourcesEnc(enc: string): string {
  const cipher = b64urlToBytes(enc);
  const key = padKeyBytes(SOURCE_ENC_KEY, 32);
  const iv = padKeyBytes(SOURCE_ENC_IV, 16);
  return utf8Decode(aesCbcDecrypt(cipher, key, iv));
}

// ---------------------------------------------------------------------------
// SHA-256 + HMAC (pure JS)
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

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

export function sha256(bytes: number[]): number[] {
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const msg = bytes.slice();
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  msg.push(
    (bitLenHi >>> 24) & 255, (bitLenHi >>> 16) & 255, (bitLenHi >>> 8) & 255, bitLenHi & 255,
    (bitLenLo >>> 24) & 255, (bitLenLo >>> 16) & 255, (bitLenLo >>> 8) & 255, bitLenLo & 255,
  );

  const w: number[] = new Array(64).fill(0);
  for (let off = 0; off < msg.length; off += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = ((msg[off + 4 * t] << 24) | (msg[off + 4 * t + 1] << 16) | (msg[off + 4 * t + 2] << 8) | msg[off + 4 * t + 3]) >>> 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = (rotr32(w[t - 15], 7) ^ rotr32(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
      const s1 = (rotr32(w[t - 2], 17) ^ rotr32(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const out: number[] = [];
  for (const h of [h0, h1, h2, h3, h4, h5, h6, h7]) {
    out.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  }
  return out;
}

export function hmacSha256(keyStr: string, msgStr: string): number[] {
  let key = utf8Encode(keyStr);
  if (key.length > 64) key = sha256(key);
  const block = new Array(64).fill(0);
  for (let i = 0; i < key.length && i < 64; i++) block[i] = key[i];
  const ipad = block.map((b) => b ^ 0x36);
  const opad = block.map((b) => b ^ 0x5c);
  return sha256([...opad, ...sha256([...ipad, ...utf8Encode(msgStr)])]);
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

const LANG_NAMES: Record<string, string> = {
  eng: "English",
  en: "English",
  hin: "Hindi",
  hi: "Hindi",
  tam: "Tamil",
  ta: "Tamil",
  tel: "Telugu",
  te: "Telugu",
  jpn: "Japanese",
  ja: "Japanese",
  chi: "Chinese",
  zho: "Chinese",
  kor: "Korean",
  ko: "Korean",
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

/** Detect the stream kind from a URL. */
export function streamKind(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.indexOf(".mpd") !== -1 || u.indexOf("manifest.mpd") !== -1) return "mpd";
  if (u.indexOf(".m3u8") !== -1 || u.indexOf("/hls") !== -1 || u.indexOf("playlist") !== -1) return "m3u8";
  if (u.indexOf(".mkv") !== -1) return "mkv";
  if (u.indexOf(".webm") !== -1) return "webm";
  return "mp4";
}
