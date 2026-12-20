// Shared AniCine helpers for the Vega provider.
//
// Site: https://anicine.live (Next.js frontend; TMDB catalog for movies/TV,
// Shikimori-sourced anime catalog)
//   JSON APIs used here (all unauthenticated, no UA filtering observed):
//     GET /api/home                                   home sections (TMDB +
//                                                     anime items)
//     GET /api/tmdb?path=<tmdb-path>&<params>         transparent TMDB proxy
//                                                     (leading-slash paths:
//                                                     /discover/movie,
//                                                     /search/multi, /movie/<id>, ...)
//     GET /api/myanimelist?path=anime&q=..&page=&limit=
//                                                     anime search (Shikimori ids)
//     GET https://shikimori.io/api/animes/<id>        anime detail fallback
//   Watch pages (detail + player combined):
//     /watch/movie/<tmdbId>-<slug>
//     /watch/tv/<tmdbId>-<slug>
//     /watch/anime/<shikimoriId>-<slug>
//
// Streams: AniCine's own player resolves to vidsrc embeds whose backend is
// Turnstile-gated (cannot be solved headlessly), so movie/TV streams reuse
// the sister-site player ecosystem (player.cinezo.live sources: Jennifer,
// Zendaya, Anne, Scarlet, Berlin, Sadie) keyed by the same TMDB ids.
// Anime streams map the title to its TMDB entry and resolve the same way.
import { Post, ProviderContext } from "../types";

export const BASE = "https://anicine.live";
export const PLAYER = "https://player.cinezo.live";
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
/** Last-resort poster so every Post/Info image is a valid URL. */
export const NO_IMAGE = "https://placehold.co/500x750/png?text=AniCine";

export const PLAYER_HEADERS: Record<string, string> = {
  Origin: PLAYER,
  Referer: `${PLAYER}/`,
};

/**
 * Plain Chrome UA for the stream CDNs (punkflix/yenime 403 requests
 * without a browser UA, and 403 some stock provider UAs). AniCine's own
 * APIs accept any UA (verified), so siteHeaders just passes through.
 */
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return { ...(providerContext.commonHeaders || {}) };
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
// AniCine JSON APIs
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
  genre_ids?: number[];
  [key: string]: any;
}

export interface MalItem {
  id?: number | string;
  idMal?: number;
  shikimoriId?: number;
  title?: { english?: string; romaji?: string; native?: string } | string;
  description?: string;
  bannerImage?: string | null;
  coverImage?: { large?: string; extraLarge?: string } | null;
  averageScore?: number;
  episodes?: number;
  airedEpisodes?: number;
  status?: string;
  seasonYear?: number;
  format?: string;
  genres?: string[];
  studios?: { nodes?: Array<{ name?: string }> } | null;
  media_type?: string;
  [key: string]: any;
}

/** TMDB proxy: fetchTmdb(ctx, "/discover/movie", [["page","1"],...]) */
export async function fetchTmdb(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]> = [],
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${BASE}/api/tmdb`, [["path", path], ...params]);
  const res = await axios.get(url, { headers: siteHeaders(providerContext), signal, timeout });
  return res.data || {};
}

export async function fetchHome(
  providerContext: ProviderContext,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(`${BASE}/api/home`, {
    headers: siteHeaders(providerContext),
    signal,
    timeout,
  });
  return res.data || {};
}

export async function fetchMalSearch(
  providerContext: ProviderContext,
  query: string,
  page: number,
  limit: number,
  signal?: AbortSignal,
): Promise<MalItem[]> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${BASE}/api/myanimelist`, [
    ["path", "anime"],
    ["q", query],
    ["page", String(Math.max(1, page || 1))],
    ["limit", String(limit || 24)],
  ]);
  const res = await axios.get(url, { headers: siteHeaders(providerContext), signal, timeout });
  const data = res.data || {};
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchShikimoriAnime(
  providerContext: ProviderContext,
  id: string,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(`https://shikimori.io/api/animes/${id}`, {
    headers: { ...(providerContext.commonHeaders || {}), "User-Agent": BROWSER_UA },
    signal,
    timeout,
  });
  return res.data || {};
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export function slugify(title: string): string {
  return String(title || "")
    .toLowerCase()
    .replace(/[أ-ي]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function watchMovieLink(id: string | number, title?: string): string {
  const s = slugify(title || "");
  return `${BASE}/watch/movie/${id}${s ? `-${s}` : ""}`;
}

export function watchTvLink(id: string | number, title?: string): string {
  const s = slugify(title || "");
  return `${BASE}/watch/tv/${id}${s ? `-${s}` : ""}`;
}

export function watchAnimeLink(id: string | number, title?: string): string {
  const s = slugify(title || "");
  return `${BASE}/watch/anime/${id}${s ? `-${s}` : ""}`;
}

export function tmdbImg(size: string, path: string | null | undefined): string {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
}

export interface AniParsedLink {
  kind: "movie" | "tv" | "anime" | "";
  id: string;
  slug: string;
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
 *  https://anicine.live/watch/movie/27205-inception
 *  https://anicine.live/watch/tv/1396-breaking-bad?season=2&episode=3
 *  https://anicine.live/watch/anime/21-one-piece?ep=5
 *  https://player.cinezo.live/embed/tv/1396/2/3   (defensive)
 */
export function parseAniLink(link: string): AniParsedLink {
  const empty: AniParsedLink = { kind: "", id: "", slug: "" };
  if (!link) return empty;
  const raw = String(link).trim();
  const s = safeDecode(raw).split(/[?#]/)[0];
  const parts = s.split("/").filter((p) => p.length > 0);

  let kind: AniParsedLink["kind"] = "";
  let idSeg = "";
  let season: number | undefined;
  let episode: number | undefined;

  const embedIdx = parts.indexOf("embed");
  if (embedIdx !== -1 && (parts[embedIdx + 1] === "movie" || parts[embedIdx + 1] === "tv")) {
    kind = parts[embedIdx + 1] as "movie" | "tv";
    idSeg = parts[embedIdx + 2] || "";
    const sn = parts[embedIdx + 3] ? parseInt(parts[embedIdx + 3], 10) : NaN;
    const en = parts[embedIdx + 4] ? parseInt(parts[embedIdx + 4], 10) : NaN;
    if (!isNaN(sn)) season = sn;
    if (!isNaN(en)) episode = en;
  } else {
    for (let i = 0; i < parts.length - 1; i++) {
      if (parts[i] === "watch" && (parts[i + 1] === "movie" || parts[i + 1] === "tv" || parts[i + 1] === "anime")) {
        kind = parts[i + 1] as AniParsedLink["kind"];
        idSeg = parts[i + 2] || "";
        break;
      }
    }
    if (!kind) {
      for (let i = 0; i < parts.length - 1; i++) {
        if (parts[i] === "movie" || parts[i] === "tv") {
          kind = parts[i] as "movie" | "tv";
          idSeg = parts[i + 1] || "";
          break;
        }
      }
    }
  }
  if (!kind || !idSeg) return empty;

  const m = idSeg.match(/^(\d+)(?:-(.*))?$/);
  if (!m) return empty;
  const id = m[1];
  const slug = m[2] || "";

  const qSeason = raw.match(/[?&]season=(\d+)/);
  const qEpisode = raw.match(/[?&]episode=(\d+)/);
  const qEp = raw.match(/[?&]ep=(\d+)/);
  if (qSeason) season = parseInt(qSeason[1], 10);
  if (qEpisode) episode = parseInt(qEpisode[1], 10);
  if (qEp && episode === undefined) episode = parseInt(qEp[1], 10);

  return { kind, id, slug, season, episode };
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
    link: type === "movie" ? watchMovieLink(item.id, title) : watchTvLink(item.id, title),
    image: poster ? `${TMDB_IMG}${poster}` : NO_IMAGE,
  };
  const date = item.release_date || item.first_air_date || "";
  const year = date.slice(0, 4);
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

export function malTitle(item: MalItem): string {
  const t: any = item.title || {};
  if (typeof t === "string") return t;
  return String(t.english || t.romaji || t.native || item.id || "").trim();
}

export function malItemToPost(item: MalItem): Post | null {
  if (!item) return null;
  const sid = item.shikimoriId !== undefined && item.shikimoriId !== null ? item.shikimoriId : item.id;
  if (sid === undefined || sid === null) return null;
  const title = malTitle(item);
  const cover: any = item.coverImage || {};
  const image = cover.large || cover.extraLarge || item.bannerImage || "";
  const post: Post = {
    title,
    link: watchAnimeLink(sid, title),
    image: image ? String(image) : NO_IMAGE,
  };
  if (item.seasonYear && /^\d{4}$/.test(String(item.seasonYear))) post.tag = String(item.seasonYear);
  return post;
}

/** Strip AniList/Shikimori markup like [character=123]Name[/character]. */
export function cleanMarkup(text: string): string {
  return String(text || "")
    .replace(/\[character=\d+\]/gi, "")
    .replace(/\[\/?character\]/gi, "")
    .replace(/\[([a-z]+=[^\]]*)\]/gi, "")
    .replace(/\[\/?[a-z]+\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Player source URL builders (mirrors the sister-site player bundle)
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
