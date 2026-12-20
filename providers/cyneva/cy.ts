// Shared Cyneva helpers for the Vega provider.
//
// Site: https://cyneva.space (Vite/React SPA, TMDB-backed catalog)
// Keyless JSON API at https://api.cyneva.space (verified):
//   GET /api/v1/catalog/genres                       -> {movie:[{id,name}], tv:[...]}
//   GET /api/v1/catalog/trending?type=all|movie|tv&window=week&page=N
//        -> {page,totalPages,totalResults,results:[cards]}
//   GET /api/v1/catalog/discover?type=movie|tv&page=N&sortBy=popularity.desc
//        &genreId=&year=&decade=&providerId=&originalLanguage=
//        -> {page,totalPages,totalResults,results:[cards]}
//   GET /api/v1/search?q=...&page=N&type=multi|movie|tv -> {results:[cards]}
//   GET /api/v1/titles/<movie|tv>/<tmdbId>           (detail: imdbId, genres[{id,name}],
//        seasons[{seasonNumber,episodeCount,...}], cast[{name,...}], posterUrl/backdropUrl full URLs)
//   GET /api/v1/titles/tv/<tmdbId>/season/<n>        -> {episodes:[{episodeNumber,name,stillUrl,...}]}
//   GET /api/v1/streams/<movie|tv>/<tmdbId>[?season=&episode=]
//        -> { sources: [{id,providerId,providerLabel,serverName,url,kind,quality,
//                        resolution,languages[],needsProxy,...}],
//             subtitles: [{id,label,lang,format,url,source}] }
//        Source/subtitle URLs may be relative proxy paths
//        (/api/v1/proxy/hls|subtitle/<id>?token=...); resolve against the API
//        origin. Proxy URLs play with only a browser UA (the signed token
//        carries the upstream headers) — verified 200 UA-only.
import { Post, ProviderContext, TextTracks } from "../types";

export const BASE = "https://cyneva.space";
export const API = "https://api.cyneva.space";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Cyneva";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Origin: BASE,
    Referer: `${BASE}/`,
    Accept: "application/json",
  };
}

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
  if (!params.length) return base;
  const qs = params
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${base}?${qs}`;
}

/** Resolve a possibly-relative API proxy URL against the API origin. */
export function absUrl(u: string): string {
  const s = String(u || "");
  if (s.indexOf("/") === 0) return `${API}${s}`;
  return s;
}

// ---------------------------------------------------------------------------
// API fetchers
// ---------------------------------------------------------------------------

export async function fetchJson(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(buildUrl(`${API}${path}`, params), {
    headers: siteHeaders(providerContext),
    signal,
    timeout,
    responseType: "text",
  });
  const data = res.data;
  return typeof data === "string" ? JSON.parse(data) : data || {};
}

export interface CyCard {
  id?: number | string;
  mediaType?: string;
  kind?: string;
  title?: string;
  name?: string;
  originalTitle?: string;
  posterUrl?: string;
  backdropUrl?: string;
  overview?: string;
  year?: number | string;
  rating?: number;
}

export async function fetchTrending(
  providerContext: ProviderContext,
  type: string,
  page: number,
  signal?: AbortSignal,
): Promise<CyCard[]> {
  const j = await fetchJson(
    providerContext,
    "/api/v1/catalog/trending",
    [
      ["type", type || "all"],
      ["window", "week"],
      ["page", String(page || 1)],
    ],
    signal,
  );
  return Array.isArray(j && j.results) ? j.results : [];
}

export interface DiscoverOpts {
  genreId?: string;
  sortBy?: string;
  year?: string;
}

export async function fetchDiscover(
  providerContext: ProviderContext,
  type: string,
  page: number,
  opts: DiscoverOpts,
  signal?: AbortSignal,
): Promise<CyCard[]> {
  const params: Array<[string, string]> = [
    ["type", type],
    ["page", String(page || 1)],
    ["sortBy", opts.sortBy || "popularity.desc"],
  ];
  if (opts.genreId) params.push(["genreId", String(opts.genreId)]);
  if (opts.year) params.push(["year", String(opts.year)]);
  const j = await fetchJson(providerContext, "/api/v1/catalog/discover", params, signal);
  return Array.isArray(j && j.results) ? j.results : [];
}

export async function fetchSearch(
  providerContext: ProviderContext,
  q: string,
  page: number,
  signal?: AbortSignal,
): Promise<CyCard[]> {
  const j = await fetchJson(
    providerContext,
    "/api/v1/search",
    [
      ["q", q],
      ["page", String(page || 1)],
      ["type", "multi"],
    ],
    signal,
  );
  return Array.isArray(j && j.results) ? j.results : [];
}

export async function fetchDetail(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchJson(providerContext, `/api/v1/titles/${kind}/${id}`, [], signal);
}

export async function fetchSeason(
  providerContext: ProviderContext,
  id: string,
  season: number,
  signal?: AbortSignal,
): Promise<any> {
  return fetchJson(providerContext, `/api/v1/titles/tv/${id}/season/${season}`, [], signal);
}

export async function fetchStreams(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<any> {
  const params: Array<[string, string]> = [];
  if (kind === "tv") {
    params.push(["season", String(season)], ["episode", String(episode)]);
  }
  return fetchJson(providerContext, `/api/v1/streams/${kind}/${id}`, params, signal);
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

export function watchMovieLink(id: string | number): string {
  return `${BASE}/watch/movie/${id}`;
}

export function watchEpisodeLink(id: string | number, season: number, episode: number): string {
  return `${BASE}/watch/tv/${id}/${season}/${episode}`;
}

export interface CyParsedLink {
  kind: "movie" | "tv" | "";
  id: string;
  season: number;
  episode: number;
}

/**
 * Parses the links cy.ts emits:
 *   /movie/<id>  /tv/<id>  /watch/movie/<id>  /watch/tv/<id>/<s>/<e>
 *   /tv/<id>?season=<s>&episode=<e>
 */
export function parseCyLink(link: string): CyParsedLink {
  const out: CyParsedLink = { kind: "", id: "", season: 0, episode: 0 };
  const s = String(link || "");
  const m = s.match(/\/(?:watch\/)?(movie|tv)\/(\d+)(?:\/(\d+))?(?:\/(\d+))?/);
  if (m) {
    out.kind = m[1] as "movie" | "tv";
    out.id = m[2];
    if (m[3]) out.season = parseInt(m[3], 10) || 0;
    if (m[4]) out.episode = parseInt(m[4], 10) || 0;
  }
  if (!out.season) {
    const q = s.match(/[?&](?:season|s)=(\d+)/);
    if (q) out.season = parseInt(q[1], 10) || 0;
  }
  if (!out.episode) {
    const q = s.match(/[?&](?:episode|e)=(\d+)/);
    if (q) out.episode = parseInt(q[1], 10) || 0;
  }
  return out;
}

export function cardToPost(item: CyCard, fallbackType?: string): Post | null {
  if (!item || item.id === undefined || item.id === null) return null;
  const kind = String(item.mediaType || item.kind || fallbackType || "").toLowerCase();
  if (kind !== "movie" && kind !== "tv") return null;
  const title = String(item.title || item.name || "").trim();
  if (!title) return null;
  return {
    title,
    link: kind === "movie" ? movieLink(item.id) : tvLink(item.id),
    image: String(item.posterUrl || NO_IMAGE),
  };
}

// ---------------------------------------------------------------------------
// Quality / stream-kind helpers
// ---------------------------------------------------------------------------

export function qualityHeight(label?: string | number): number | undefined {
  if (typeof label === "number" && label > 0) return label;
  const s = String(label || "").toLowerCase();
  if (s.indexOf("2160") !== -1 || s.indexOf("4k") !== -1) return 2160;
  const m = s.match(/(\d{3,4})/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (!isNaN(n)) return n;
  }
  return undefined;
}

export function bucketForHeight(h: number | undefined): string | undefined {
  if (!h) return undefined;
  if (h >= 1600) return "2160";
  if (h >= 900) return "1080";
  if (h >= 600) return "720";
  if (h >= 400) return "480";
  if (h >= 300) return "360";
  return "240";
}

export function streamKind(url: string, kindHint?: string): string {
  const path = String(url || "").toLowerCase().split(/[?#]/)[0];
  const k = String(kindHint || "").toLowerCase();
  if (k === "mpd" || path.slice(-4) === ".mpd") return "mpd";
  if (k === "mkv" || path.slice(-4) === ".mkv") return "mkv";
  if (k === "webm" || path.slice(-5) === ".webm") return "webm";
  if (
    k === "mp4" ||
    path.slice(-4) === ".mp4" ||
    path.slice(-4) === ".mov" ||
    path.slice(-4) === ".avi"
  )
    return "mp4";
  return "m3u8";
}

// ---------------------------------------------------------------------------
// Subtitles
// ---------------------------------------------------------------------------

const LANG_NAMES: Record<string, string> = {
  en: "English",
  english: "English",
  hi: "Hindi",
  ta: "Tamil",
  te: "Telugu",
  ml: "Malayalam",
  kn: "Kannada",
  bn: "Bengali",
  mr: "Marathi",
  pa: "Punjabi",
  gu: "Gujarati",
  ar: "Arabic",
  ur: "Urdu",
  es: "Spanish",
  fr: "French",
  de: "German",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  ru: "Russian",
  pt: "Portuguese",
  it: "Italian",
  tr: "Turkish",
  vi: "Vietnamese",
  id: "Indonesian",
  th: "Thai",
  und: "Unknown",
};

export function languageName(label?: string): string {
  const s = String(label || "").trim();
  if (!s) return "Unknown";
  return LANG_NAMES[s.toLowerCase()] || s;
}

export function toTextTrackList(subs: any, enabled: boolean): TextTracks {
  const tracks: TextTracks = [];
  if (!enabled || !Array.isArray(subs)) return tracks;
  const seen = new Set<string>();
  for (const s of subs) {
    if (!s || !s.url) continue;
    const url = absUrl(String(s.url));
    if (seen.has(url)) continue;
    seen.add(url);
    const name = languageName(s.label || s.lang || s.language);
    const fmt = String(s.format || "").toLowerCase();
    const clean = url.split(/[?#]/)[0].toLowerCase();
    const isSrt = fmt === "srt" || clean.slice(-4) === ".srt";
    tracks.push({
      title: name,
      language: name,
      type: isSrt ? "application/x-subrip" : "text/vtt",
      uri: url,
    });
  }
  return tracks;
}
