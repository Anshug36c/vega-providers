// Shared ArrowTV helpers for the Vega provider.
//
// Site: https://arrowtv.net (Next.js frontend, TMDB-backed catalog; sister
// site of cinezo.st — same APIs and the same player.cinezo.live player)
//   Browse/search APIs (site's own Next API routes, JSON):
//     GET /api/discover?type=movie|tv&page=N&genre=<tmdbId>&country=KR&lang=ko
//     GET /api/categories?genre=<tmdbId>&type=movie|tv&page=N
//     GET /api/trending                    (fixed Top-10 movies list)
//     GET /api/search?q=...&type=all       (mixed movie+tv results)
//   Detail pages are server-rendered HTML:
//     GET /movie/<tmdbId>  /tv/<tmdbId>   (title logo img, meta description,
//                                          .t-genres chips, .t-person cast,
//                                          seasons embedded in the RSC payload;
//                                          the main item's poster_path is NOT
//                                          in the payload — hero is img.tz-pic)
//   Watch pages embed the player iframe:
//     GET /watch/movie/<id> -> https://player.cinezo.live/embed/movie/<id>
//     GET /watch/tv/<id>    -> https://player.cinezo.live/embed/tv/<id>/<s>/<e>
//
// Player sources (replicated from the player's own bundle logic):
//   jennifer -> GET https://punkflix.net/<movie|tv/...>.json
//   anne     -> GET https://q.vidgold.vip/pk/<...>/index.m3u8  (must start #EXTM3U)
//   zendaya  -> flikhub proxy (proxy3, then proxy1) mode=json sources=zendaya&hevc=1
//               (player itself calls proxy.yenime.net directly; kept as fallback)
//   scarlet  -> same with sources=scarlet (returns per-quality mp4 files)
//   berlin   -> same with sources=berlin
//   sadie    -> same with sources=sadie
// All source requests and all returned stream URLs need the player origin
// headers (Origin/Referer https://player.cinezo.live) — punkflix CDN
// returns 403 without them.
import { Post, ProviderContext } from "../types";

export const BASE = "https://arrowtv.net";
export const PLAYER = "https://player.cinezo.live";
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";

export const PLAYER_HEADERS: Record<string, string> = {
  Origin: PLAYER,
  Referer: `${PLAYER}/`,
};

/**
 * arrowtv.net / punkflix sit behind Cloudflare rules that 403 some of the
 * stock provider UAs (app Android UA, CLI harness Windows UA) while
 * accepting this plain Chrome UA. Empirically verified against both the
 * site API and the punkflix CDN, so it overrides commonHeaders here.
 */
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...(providerContext.commonHeaders || {}), "User-Agent": BROWSER_UA };
}

export function sourceHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...(providerContext.commonHeaders || {}), ...PLAYER_HEADERS, "User-Agent": BROWSER_UA };
}

/**
 * Headers for returned Stream objects. The punkflix/yenime CDNs 403
 * requests without a browser User-Agent (and 403 some stock provider
 * UAs), so send BROWSER_UA alongside Origin/Referer.
 */
export function streamHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...PLAYER_HEADERS, "User-Agent": BROWSER_UA };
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
// Site API: discover / trending / search
// ---------------------------------------------------------------------------

export interface CzItem {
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

export async function fetchDiscover(
  providerContext: ProviderContext,
  type: string,
  page: number,
  extra: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<CzItem[]> {
  const { axios } = providerContext;
  const headers = siteHeaders(providerContext);
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${BASE}/api/discover`, [
    ["type", type],
    ["page", String(Math.max(1, page || 1))],
    ...extra,
  ]);
  const res = await axios.get(url, { headers, signal, timeout });
  const data = res.data || {};
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchTrending(
  providerContext: ProviderContext,
  signal?: AbortSignal,
): Promise<CzItem[]> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(`${BASE}/api/trending`, { headers: siteHeaders(providerContext), signal, timeout });
  return Array.isArray(res.data) ? res.data : [];
}

export async function fetchSearch(
  providerContext: ProviderContext,
  query: string,
  signal?: AbortSignal,
): Promise<CzItem[]> {
  const { axios } = providerContext;
  const headers = siteHeaders(providerContext);
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${BASE}/api/search`, [
    ["q", query],
    ["type", "all"],
  ]);
  const res = await axios.get(url, { headers, signal, timeout });
  return Array.isArray(res.data) ? res.data : [];
}

export function itemToPost(item: CzItem, fallbackType?: string): Post | null {
  if (!item || item.id === undefined || item.id === null) return null;
  let type = item.media_type === "movie" || item.media_type === "tv" ? item.media_type : fallbackType;
  if (type !== "movie" && type !== "tv") type = "movie";
  const title = (item.title || item.name || String(item.id)).trim();
  const poster = item.poster_path || item.backdrop_path || "";
  const post: Post = {
    title,
    link: `${BASE}/${type}/${item.id}`,
    image: poster ? `${TMDB_IMG}${poster}` : "",
  };
  const date = item.release_date || item.first_air_date || "";
  const year = date.slice(0, 4);
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

// ---------------------------------------------------------------------------
// Detail page parsing (server-rendered HTML + embedded TMDB JSON)
// ---------------------------------------------------------------------------

export interface CzParsedLink {
  type: "movie" | "tv" | "";
  id: string;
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
 *  https://arrowtv.net/movie/27205
 *  https://arrowtv.net/tv/1396
 *  https://arrowtv.net/watch/movie/27205
 *  https://arrowtv.net/watch/tv/1396?season=2&episode=3
 *  https://player.cinezo.live/embed/movie/27205
 *  https://player.cinezo.live/embed/tv/1396/2/3
 */
export function parseCzLink(link: string): CzParsedLink {
  const empty: CzParsedLink = { type: "", id: "" };
  if (!link) return empty;
  const s = safeDecode(String(link).trim()).split(/[?#]/)[0];
  const parts = s.split("/").filter((p) => p.length > 0);

  // player embed: [..., "embed", "movie"|"tv", id, season?, episode?]
  const embedIdx = parts.indexOf("embed");
  if (embedIdx !== -1 && (parts[embedIdx + 1] === "movie" || parts[embedIdx + 1] === "tv")) {
    const type = parts[embedIdx + 1] as "movie" | "tv";
    const id = parts[embedIdx + 2] || "";
    if (!/^\d+$/.test(id)) return empty;
    const season = parts[embedIdx + 3] ? parseInt(parts[embedIdx + 3], 10) : undefined;
    const episode = parts[embedIdx + 4] ? parseInt(parts[embedIdx + 4], 10) : undefined;
    return {
      type,
      id,
      season: season !== undefined && !isNaN(season) ? season : undefined,
      episode: episode !== undefined && !isNaN(episode) ? episode : undefined,
    };
  }

  // site pages: [..., "movie"|"tv", id] or [..., "watch", "movie"|"tv", id, s?, e?]
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "movie" || parts[i] === "tv") {
      const id = parts[i + 1];
      if (/^\d+$/.test(id)) {
        const season = parts[i + 2] ? parseInt(parts[i + 2], 10) : undefined;
        const episode = parts[i + 3] ? parseInt(parts[i + 3], 10) : undefined;
        return {
          type: parts[i] as "movie" | "tv",
          id,
          season: season !== undefined && !isNaN(season) ? season : undefined,
          episode: episode !== undefined && !isNaN(episode) ? episode : undefined,
        };
      }
    }
  }

  // season/episode as query params (?season=2&episode=3)
  const raw = String(link);
  const qm = raw.match(/[?&]season=(\d+)/);
  const em = raw.match(/[?&]episode=(\d+)/);
  if (qm || em) {
    const base = parseCzLink(raw.split(/[?#]/)[0]);
    if (base.type) {
      if (qm) base.season = parseInt(qm[1], 10);
      if (em) base.episode = parseInt(em[1], 10);
      return base;
    }
  }
  return empty;
}

export async function fetchDetailHtml(
  providerContext: ProviderContext,
  type: string,
  id: string,
  signal?: AbortSignal,
): Promise<string> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(`${BASE}/${type}/${id}`, {
    headers: siteHeaders(providerContext),
    signal,
    timeout,
    responseType: "text",
  });
  return typeof res.data === "string" ? res.data : JSON.stringify(res.data || "");
}

function rxFirst(html: string, re: RegExp): string {
  const m = html.match(re);
  return m ? m[1] : "";
}

/** First poster_path in the embedded TMDB JSON is the detail item's own poster. */
export function firstPosterPath(html: string): string {
  return rxFirst(html, /poster_path[^A-Za-z0-9]{0,6}(\/[A-Za-z0-9._-]+\.jpg)/);
}

export function firstBackdropPath(html: string): string {
  return rxFirst(html, /backdrop_path[^A-Za-z0-9]{0,6}(\/[A-Za-z0-9._-]+\.jpg)/);
}

/** ArrowTV hero backdrop <img class="tz-pic" src="https://image.tmdb.org/t/p/w1280/..."> */
export function heroImage(html: string): string {
  const m = html.match(/<img[^>]*class="[^"]*tz-pic[^"]*"[^>]*src="([^"]+)"/);
  return m ? m[1] : "";
}

export function firstImdbId(html: string): string {
  return rxFirst(html, /(tt\d{7,8})/);
}

export function firstVoteAverage(html: string): number | undefined {
  const v = rxFirst(html, /vote_average[^0-9]{0,6}([0-9]+(?:\.[0-9]+)?)/);
  const n = parseFloat(v);
  return v && !isNaN(n) && n > 0 ? n : undefined;
}

/** Genre names from the detail item's embedded genres array (first block). */
export function genreNames(html: string): string[] {
  const blockMatch = html.match(/genres[^]]{0,500}\]/);
  if (!blockMatch) return [];
  const block = blockMatch[0];
  const names: string[] = [];
  const re = /"name"[^A-Za-z0-9]{0,6}([A-Z][A-Za-z &]{1,30})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const name = m[1].trim();
    if (name && names.indexOf(name) === -1) names.push(name);
  }
  return names.slice(0, 8);
}

export interface CzSeason {
  season: number;
  episodes: number;
}

/**
 * Seasons + episode counts from the embedded TMDB detail JSON.
 * In the payload each season object serialises episode_count BEFORE
 * season_number, so the two sequences pair up by index when zipped:
 * season_numbers sorted ascending  <->  episode_counts in order.
 */
export function parseSeasons(html: string): CzSeason[] {
  const seasonNums: number[] = [];
  const sre = /season_number[^0-9]{0,6}(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = sre.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (!isNaN(n) && seasonNums.indexOf(n) === -1) seasonNums.push(n);
  }
  seasonNums.sort((a, b) => a - b);

  const counts: number[] = [];
  const cre = /episode_count[^0-9]{0,6}(\d+)/g;
  while ((m = cre.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (!isNaN(n)) counts.push(n);
  }

  const out: CzSeason[] = [];
  for (let i = 0; i < seasonNums.length && i < counts.length; i++) {
    out.push({ season: seasonNums[i], episodes: counts[i] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Player source URL builders (mirrors the player bundle's nr() function)
// ---------------------------------------------------------------------------

const FLIKHUB_HOSTS = ["https://proxy3.flikhub.net", "https://proxy1.flikhub.net"];

export function jenniferUrl(type: string, id: string, season?: number, episode?: number): string {
  if (type === "tv" && season !== undefined && episode !== undefined) {
    return `https://punkflix.net/tv/${id}/${season}/${episode}.json`;
  }
  if (type === "tv") return `https://punkflix.net/tv/${id}.json`;
  return `https://punkflix.net/movie/${id}.json`;
}

export function anneUrl(type: string, id: string, season?: number, episode?: number): string {
  if (type === "tv" && season !== undefined && episode !== undefined) {
    return `https://q.vidgold.vip/pk/tv/${id}/${season}/${episode}/index.m3u8`;
  }
  if (type === "tv") return `https://q.vidgold.vip/pk/tv/${id}/index.m3u8`;
  return `https://q.vidgold.vip/pk/movie/${id}/index.m3u8`;
}

/** Ordered endpoint attempts for the yenime/flikhub JSON sources. */
export function proxySourceUrls(
  source: string,
  type: string,
  id: string,
  season?: number,
  episode?: number,
): string[] {
  const urls: string[] = [];
  const isTv = type === "tv" && season !== undefined && episode !== undefined;
  const path = isTv
    ? `/tv?id=${id}&season=${season}&episode=${episode}&mode=json&sources=${source}&hevc=1`
    : type === "tv"
      ? `/tv?id=${id}&mode=json&sources=${source}&hevc=1`
      : `/movie?id=${id}&mode=json&sources=${source}&hevc=1`;

  // proxy3 first (proxy1 is 403 from some networks), then the direct
  // yenime endpoints the player itself uses, then proxy1.
  urls.push(`${FLIKHUB_HOSTS[0]}${path}`);
  urls.push(`https://proxy.yenime.net${path}`);
  urls.push(`${FLIKHUB_HOSTS[1]}${path}`);
  return urls;
}

export const SOURCE_LABELS: Record<string, string> = {
  jennifer: "Jennifer 4K",
  anne: "Anne",
  zendaya: "Zendaya",
  scarlet: "Scarlet",
  berlin: "Berlin",
  sadie: "Sadie (Hindi)",
};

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

/** Detect the stream kind from a URL the way the player does. */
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
