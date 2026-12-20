// Shared Racz helpers for the Vega provider.
//
// Site: https://www.racz.to (Next.js Pages Router; TMDB catalog for
// movies/TV, vidy.st anime catalog)
//   JSON APIs used here (all unauthenticated):
//     GET https://db.wecollege.net/3<tmdb-path>        keyless TMDB proxy
//     GET https://anime.vidy.st/api/search|filter|info|episodes
//     GET https://api.wecollege.net/seed?mediaId=<tmdbId>
//     GET https://api.wecollege.net/<city>/sources?... encrypted stream
//         lists (custom cipher, see decryptSources below; needs full
//         browser headers — plain axios must send Origin/Referer/
//         sec-ch-ua/Sec-Fetch-* or the API returns {"error":"forbidden"})
//     GET https://api.wecollege.net/anikoto/sources-id?providerId=&episodeId=&dub=
//         anime streams (plain JSON)
//   Watch/detail pages:
//     /movie/<tmdbId>  /tv/<tmdbId>  /anime/<providerSlug>
//
// The stream "cities" (miami, boise, ...) mirror the site's own player
// provider list, in the same order.
import { Post, ProviderContext } from "../types";

export const BASE = "https://www.racz.to";
const TMDB_PROXY = "https://db.wecollege.net/3";
const ANIME_API = "https://anime.vidy.st/api";
const STREAM_API = "https://api.wecollege.net";
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
/** Last-resort poster so every Post/Info image is a valid URL. */
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Racz";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

/** Full browser header set the stream API insists on (verified). */
export const API_HEADERS: Record<string, string> = {
  "User-Agent": BROWSER_UA,
  Origin: BASE,
  Referer: `${BASE}/`,
  Accept: "*/*",
  "Accept-Language": "en-US,en;q=0.9",
  "sec-ch-ua": '"Chromium";v="133", "Google Chrome";v="133", "Not(A:Brand";v="99"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "cross-site",
};

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...(providerContext.commonHeaders || {}) };
}

export function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...(providerContext.commonHeaders || {}), ...API_HEADERS };
}

/** Headers for returned Stream objects (CDNs 403 without Referer). */
export function streamHeaders(): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Origin: BASE,
    Referer: `${BASE}/`,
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
// TMDB proxy (db.wecollege.net/3)
// ---------------------------------------------------------------------------

export interface TmdbItem {
  id?: number | string;
  title?: string;
  name?: string;
  media_type?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  [key: string]: any;
}

export async function fetchTmdb(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]> = [],
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${TMDB_PROXY}${path}`, params);
  const res = await axios.get(url, { headers: siteHeaders(providerContext), signal, timeout });
  return res.data || {};
}

export function tmdbImg(size: string, path: string | null | undefined): string {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
}

// ---------------------------------------------------------------------------
// Anime API (anime.vidy.st/api)
// ---------------------------------------------------------------------------

export interface AnimeCard {
  slug?: string;
  animeId?: string | number;
  poster?: string;
  title?: string;
  sub?: number;
  dub?: number;
  type?: string;
  rating?: string | number;
  genres?: string[];
  [key: string]: any;
}

async function fetchAnimeApi(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]> = [],
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${ANIME_API}${path}`, params);
  const res = await axios.get(url, { headers: siteHeaders(providerContext), signal, timeout });
  const data = res.data || {};
  return data.results !== undefined ? data.results : data;
}

/** providerId = first segment of the anime slug ("one-piece-odmau/ep-1" -> "one-piece-odmau"). */
export function animeProviderId(slug: string): string {
  return String(slug || "").split("/")[0];
}

export async function fetchAnimeSearch(
  providerContext: ProviderContext,
  query: string,
  page: number,
  signal?: AbortSignal,
): Promise<AnimeCard[]> {
  const data = await fetchAnimeApi(
    providerContext,
    "/search",
    [
      ["keyword", query],
      ["page", String(Math.max(1, page || 1))],
    ],
    signal,
  );
  return data && Array.isArray(data.data) ? data.data : [];
}

export async function fetchAnimeFilter(
  providerContext: ProviderContext,
  sort: string,
  page: number,
  signal?: AbortSignal,
): Promise<AnimeCard[]> {
  const data = await fetchAnimeApi(
    providerContext,
    "/filter",
    [
      ["page", String(Math.max(1, page || 1))],
      ["sort", sort || "most-viewed"],
    ],
    signal,
  );
  return data && Array.isArray(data.data) ? data.data : [];
}

export async function fetchAnimeInfo(
  providerContext: ProviderContext,
  providerId: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchAnimeApi(providerContext, "/info", [["id", providerId]], signal);
}

export interface AnimeEpisode {
  id: string;
  episode_no: number;
  title?: string;
  [key: string]: any;
}

export async function fetchAnimeEpisodes(
  providerContext: ProviderContext,
  providerId: string,
  signal?: AbortSignal,
): Promise<AnimeEpisode[]> {
  const data = await fetchAnimeApi(
    providerContext,
    `/episodes/${encodeURIComponent(providerId)}`,
    [],
    signal,
  );
  return data && Array.isArray(data.episodes) ? data.episodes : [];
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export function movieLink(id: string | number): string {
  return `${BASE}/movie/${id}`;
}

export function tvLink(id: string | number): string {
  return `${BASE}/tv/${id}`;
}

export function animeLink(providerId: string): string {
  return `${BASE}/anime/${providerId}`;
}

export interface RzParsedLink {
  kind: "movie" | "tv" | "anime" | "";
  id: string; // tmdbId (movie/tv) or anime providerId (anime)
  season?: number;
  episode?: number;
  episodeId?: string;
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
 *  https://www.racz.to/movie/27205
 *  https://www.racz.to/tv/1396?season=2&episode=3
 *  https://www.racz.to/anime/one-piece-odmau?ep=5&eid=30298
 */
export function parseRzLink(link: string): RzParsedLink {
  const empty: RzParsedLink = { kind: "", id: "" };
  if (!link) return empty;
  const raw = String(link).trim();
  const s = safeDecode(raw).split(/[?#]/)[0];
  const parts = s.split("/").filter((p) => p.length > 0);

  let kind: RzParsedLink["kind"] = "";
  let id = "";
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "movie" || parts[i] === "tv" || parts[i] === "anime") {
      kind = parts[i] as RzParsedLink["kind"];
      id = parts[i + 1];
      break;
    }
  }
  if (!kind || !id) return empty;
  if ((kind === "movie" || kind === "tv") && !/^\d+$/.test(id)) return empty;

  const out: RzParsedLink = { kind, id };
  const qSeason = raw.match(/[?&]season=(\d+)/);
  const qEpisode = raw.match(/[?&]episode=(\d+)/);
  const qEp = raw.match(/[?&]ep=(\d+)/);
  const qEid = raw.match(/[?&]eid=([A-Za-z0-9_-]+)/);
  if (qSeason) out.season = parseInt(qSeason[1], 10);
  if (qEpisode) out.episode = parseInt(qEpisode[1], 10);
  if (qEp && out.episode === undefined) out.episode = parseInt(qEp[1], 10);
  if (qEid) out.episodeId = qEid[1];
  return out;
}

// ---------------------------------------------------------------------------
// Post builders
// ---------------------------------------------------------------------------

export function tmdbItemToPost(item: TmdbItem, fallbackType?: string): Post | null {
  if (!item || item.id === undefined || item.id === null) return null;
  let type = item.media_type === "movie" || item.media_type === "tv" ? item.media_type : fallbackType;
  if (type !== "movie" && type !== "tv") type = "movie";
  const title = String(item.title || item.name || item.id).trim();
  const poster = item.poster_path || item.backdrop_path || "";
  const post: Post = {
    title,
    link: type === "movie" ? movieLink(item.id) : tvLink(item.id),
    image: poster ? `${TMDB_IMG}${poster}` : NO_IMAGE,
  };
  const date = item.release_date || item.first_air_date || "";
  const year = date.slice(0, 4);
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

export function animeCardToPost(item: AnimeCard): Post | null {
  if (!item) return null;
  const pid = animeProviderId(String(item.slug || ""));
  if (!pid) return null;
  const post: Post = {
    title: String(item.title || pid).trim(),
    link: animeLink(pid),
    image: item.poster ? String(item.poster) : NO_IMAGE,
  };
  return post;
}

// ---------------------------------------------------------------------------
// Stream source decryption (ported from the site's player bundle)
// ---------------------------------------------------------------------------

const CIPHER_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
];
const CIPHER_MAGIC = [109, 118, 109, 49]; // "mvm1"

function fmix32(e0: number): number {
  let e = e0 >>> 0;
  e ^= e >>> 16;
  e = Math.imul(e, 0x85ebca6b) >>> 0;
  e ^= e >>> 13;
  e = Math.imul(e, 0xc2b2ae35) >>> 0;
  return (e ^= e >>> 16) >>> 0;
}

function rotl32(e0: number, a0: number): number {
  let e = e0 >>> 0;
  const a = a0 & 31;
  return a === 0 ? e >>> 0 : ((e << a) | (e >>> (32 - a))) >>> 0;
}

interface CipherState {
  S: Array<number | undefined>;
  acc: number;
}

function cipherInit(seedStr: string, mediaId: number): CipherState {
  let a = 0x811c9dc5;
  for (let i = 0; i < seedStr.length; i++) {
    a = Math.imul(a ^ seedStr.charCodeAt(i), 0x1000193) >>> 0;
  }
  let n = fmix32(fmix32(a) ^ fmix32((mediaId >>> 0) ^ 0x9e3779b9)) >>> 0;
  const S: Array<number | undefined> = new Array(61).fill(undefined);
  for (let e = 0; e < 8; e++) {
    const idx = n % 61;
    n = rotl32((n + 0x9e3779b9) >>> 0, 7 + (7 & e));
    S[idx] = (n ^ fmix32(n)) >>> 0;
    n = fmix32((n + idx) >>> 0);
  }
  return { S, acc: fmix32((0xa5a5a5a5 ^ n) >>> 0) >>> 0 };
}

function cipherWord(st: CipherState, counter: number): number {
  const d = st.acc % 61;
  const has = st.S[d] !== undefined;
  const i = has ? -1 : 0;
  const r0 = (st.S[d] || 0) >>> 0;
  const c = Math.imul(0x9e3779b9, counter + 1) >>> 0;
  const t = st.acc;
  const s = (r0 ^ c) >>> 0;
  let b = (((t ^ s) >>> 0) | ((t & s & i) >>> 0)) >>> 0;
  b = (rotl32((b + st.acc) >>> 0, 31 & d) ^ rotl32(st.acc, 31 & Math.imul(d, 7))) >>> 0;
  const lnew = fmix32((b + 0x9e3779b9) >>> 0);
  st.S[d] = lnew >>> 0;
  st.acc = lnew;
  return lnew >>> 0;
}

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

/** Decrypts a `<city>/sources` payload. Throws on magic mismatch. */
export function decryptSources(encB64: string, seedStr: string, mediaId: number): string {
  const cipher = b64urlToBytes(encB64);
  const st = cipherInit(seedStr, mediaId);
  const ks: number[] = new Array(cipher.length);
  let ctr = 0;
  for (let e = 0; e < cipher.length; ) {
    const w = cipherWord(st, ctr++);
    ks[e++] = w & 255;
    if (e < cipher.length) ks[e++] = (w >>> 8) & 255;
    if (e < cipher.length) ks[e++] = (w >>> 16) & 255;
    if (e < cipher.length) ks[e++] = (w >>> 24) & 255;
  }
  const plain: number[] = new Array(cipher.length);
  for (let e = 0; e < cipher.length; e++) plain[e] = cipher[e] ^ ks[e];
  for (let e = 0; e < CIPHER_MAGIC.length; e++) {
    if (plain[e] !== CIPHER_MAGIC[e]) throw new Error("decrypt failed: bad seed or tampered payload");
  }
  return utf8Decode(plain.slice(CIPHER_MAGIC.length));
}

// ---------------------------------------------------------------------------
// Stream API (api.wecollege.net)
// ---------------------------------------------------------------------------

export const CITIES: Array<{ slug: string; name: string }> = [
  { slug: "miami", name: "Miami" },
  { slug: "boise", name: "Boise" },
  { slug: "nashville", name: "Nashville" },
  { slug: "chicago", name: "Chicago" },
  { slug: "vegas", name: "Vegas" },
  { slug: "reno", name: "Reno" },
  { slug: "oakland", name: "Oakland" },
  { slug: "seattle", name: "Seattle" },
  { slug: "phoenix", name: "Phoenix" },
  { slug: "atlanta", name: "Atlanta" },
  { slug: "portland", name: "Portland" },
  { slug: "austin", name: "Austin" },
  { slug: "dallas", name: "Dallas" },
  { slug: "munich", name: "Munich" },
  { slug: "berlin", name: "Berlin" },
  { slug: "paris", name: "Paris" },
  { slug: "delhi", name: "Delhi" },
  { slug: "cancun", name: "Cancun" },
];

const seedCache = new Map<string, { seed: string; expiresAt: number }>();

export async function fetchSeed(
  providerContext: ProviderContext,
  mediaId: string,
  signal?: AbortSignal,
  forceFresh?: boolean,
): Promise<string> {
  const key = `${STREAM_API}|${mediaId}`;
  const now = Date.now();
  const hit = seedCache.get(key);
  if (!forceFresh && hit && hit.expiresAt - 5000 > now) return hit.seed;

  const { axios } = providerContext;
  const url = buildUrl(`${STREAM_API}/seed`, [["mediaId", String(mediaId)]]);
  const res = await axios.get(url, {
    headers: apiHeaders(providerContext),
    signal,
    timeout: 15000,
    responseType: "text",
  });
  const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data || {};
  const seed = String(data.seed || "");
  const ttlMs = typeof data.ttlMs === "number" ? data.ttlMs : 30000;
  if (seed) seedCache.set(key, { seed, expiresAt: now + ttlMs });
  return seed;
}

export interface CitySources {
  sources: Array<{ url?: string; quality?: string }>;
  subtitles: Array<{ url?: string; lang?: string; language?: string }>;
  thumbnail?: string;
}

export async function fetchCitySources(
  providerContext: ProviderContext,
  citySlug: string,
  params: Array<[string, string]>,
  mediaId: string,
  signal?: AbortSignal,
): Promise<CitySources | null> {
  const { axios } = providerContext;
  const headers = apiHeaders(providerContext);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const seed = await fetchSeed(providerContext, mediaId, signal, attempt > 0);
      if (!seed) return null;
      const url = buildUrl(`${STREAM_API}/${citySlug}/sources`, [...params, ["seed", seed]]);
      const res = await axios.get(url, { headers, signal, timeout: 20000, responseType: "text" });
      const text = typeof res.data === "string" ? res.data.trim() : JSON.stringify(res.data || "");
      const plain = decryptSources(text, seed, parseInt(mediaId, 10));
      const parsed = JSON.parse(plain);
      return {
        sources: Array.isArray(parsed.sources) ? parsed.sources : [],
        subtitles: Array.isArray(parsed.subtitles) ? parsed.subtitles : [],
        thumbnail: parsed.thumbnail ? String(parsed.thumbnail) : undefined,
      };
    } catch (e: any) {
      const status = e && e.response ? e.response.status : 0;
      // 401 -> stale seed: loop once more with a fresh seed.
      if (status === 401 && attempt === 0) continue;
      if (attempt === 0 && e && String(e.message || "").indexOf("decrypt failed") !== -1) continue;
      return null;
    }
  }
  return null;
}

export async function fetchAnimeSources(
  providerContext: ProviderContext,
  providerId: string,
  episodeId: string,
  signal?: AbortSignal,
): Promise<{ sources: Array<{ server?: string; quality?: string; url?: string }>; subtitles: Array<{ url?: string; lang?: string; language?: string }> } | null> {
  const { axios } = providerContext;
  const url = buildUrl(`${STREAM_API}/anikoto/sources-id`, [
    ["providerId", providerId],
    ["episodeId", episodeId],
    ["dub", "false"],
  ]);
  try {
    const res = await axios.get(url, {
      headers: apiHeaders(providerContext),
      signal,
      timeout: 20000,
    });
    const data = res.data || {};
    const ms = data.mediaSources || {};
    return {
      sources: Array.isArray(ms.sources) ? ms.sources : [],
      subtitles: Array.isArray(ms.subtitles) ? ms.subtitles : [],
    };
  } catch (e) {
    return null;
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
