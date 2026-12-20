// Shared Vumeto helpers for the Vega provider.
//
// Site: https://vumeto.live (vanilla-JS SPA, TMDB-backed catalog).
//
// vumeto.live exposes a keyless JSON API used by its own frontend:
//   GET /api/home                        -> { items: [...] } (mixed kinds)
//   GET /catalog.json?v=popular-home-2   -> [...] (popular catalog)
//   GET /api/trending?type=all&window=week -> { items: [...] }
//   GET /api/title?id=<tmdbId>&type=movie|tv -> { item: {...} }
//   GET /api/season?id=<tmdbId>&season=<n>   -> { episodes: [...] }
//   GET /api/search?q=<text>                 -> { items: [...] }
//   GET /api/config -> { embedOrigin: "https://player.vumeto.live", ... }
//
// Playback lives on the player origin (player.vumeto.live):
//   GET /embed/movie/<id> | /embed/tv/<id>/<s>/<e>
//       -> HTML shell with <meta name="vumeto-session" content="...">
//          (per-title session token, no cookies involved)
//   GET /_player/resolve?type=&id=&season=&episode=&provider=<id>
//       with header X-Vumeto-Session: <token>
//       -> { sources: [{ url, directUrl?, type, quality, label,
//                        provider, subtitles: [{url, lang, label}] }] }
// Provider lanes: stream-library ("Astra", absolute media.vumeto.live
// HLS), uwu ("Kumo", signed directUrl HLS), moviebox-0930 ("Orion",
// signed directUrl MP4 behind the relay), streamm4u ("Flux", relay-only
// /media/... MP4s) and vidy-miami ("Vega"). Relay /media/ URLs answer
// 403 "Media is available inside the player" to plain clients but play
// when the request carries Sec-Fetch-* same-origin headers, which is
// what stream.ts attaches for relay links.
//
// FebBox playback on the site needs a browser extension + the visitor's
// own FebBox login (postMessage RPC) and cannot be used here; the
// built-in player lanes above are used instead, with the cross-provider
// fallback fleet (Cyneva API + NFlixTV lanes) as a safety net.
import { Post, ProviderContext } from "../types";

export const BASE = "https://vumeto.live";
export const PAGE = "https://player.vumeto.live";
export const PROXY = "https://nflixtv.cc";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Vumeto";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/`,
    Accept: "application/json",
  };
}

export function playerHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${PAGE}/`,
    Accept: "application/json",
  };
}

export function proxyHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${PROXY}/`,
    Accept: "application/json",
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
  return 30000;
}

function buildUrl(base: string, params: Array<[string, string]>): string {
  if (!params.length) return base;
  const qs = params
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${base}?${qs}`;
}

export async function fetchTextUrl(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(url, { headers, signal, timeout, responseType: "text" });
  const data = res.data;
  return typeof data === "string" ? data : String(data || "");
}

export async function fetchJsonUrl(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<any> {
  const text = await fetchTextUrl(providerContext, url, headers, signal);
  return text ? JSON.parse(text) : {};
}

// ---------------------------------------------------------------------------
// Native vumeto.live API
// ---------------------------------------------------------------------------

export interface VmItem {
  id?: number | string;
  kind?: string; // "movies" | "series" | "anime" | "cartoons"
  type?: string; // "movie" | "tv"
  title?: string;
  originalTitle?: string;
  overview?: string;
  year?: string;
  rating?: number;
  poster?: string;
  backdrop?: string;
  logo?: string;
  genres?: string[];
  cast?: Array<{ name?: string }>;
  directors?: string[];
  creators?: string[];
  trailer?: string;
  seasons?: Array<{ number?: number; name?: string; count?: number }>;
  episodes?: number;
  runtime?: number;
  certification?: string;
  [key: string]: any;
}

function itemsOf(j: any): VmItem[] {
  if (Array.isArray(j)) return j;
  if (j && Array.isArray(j.items)) return j.items;
  return [];
}

export async function fetchHomeItems(
  providerContext: ProviderContext,
  signal?: AbortSignal,
): Promise<VmItem[]> {
  const j = await fetchJsonUrl(
    providerContext,
    `${BASE}/api/home`,
    apiHeaders(providerContext),
    signal,
  );
  return itemsOf(j);
}

export async function fetchCatalogItems(
  providerContext: ProviderContext,
  signal?: AbortSignal,
): Promise<VmItem[]> {
  const j = await fetchJsonUrl(
    providerContext,
    `${BASE}/catalog.json?v=popular-home-2`,
    apiHeaders(providerContext),
    signal,
  );
  return itemsOf(j);
}

export async function fetchTrendingItems(
  providerContext: ProviderContext,
  signal?: AbortSignal,
): Promise<VmItem[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${BASE}/api/trending`, [
      ["type", "all"],
      ["window", "week"],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return itemsOf(j);
}

export async function fetchNativeSearch(
  providerContext: ProviderContext,
  query: string,
  signal?: AbortSignal,
): Promise<VmItem[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${BASE}/api/search`, [["q", query]]),
    apiHeaders(providerContext),
    signal,
  );
  return itemsOf(j);
}

export async function fetchTitle(
  providerContext: ProviderContext,
  type: string,
  id: string,
  signal?: AbortSignal,
): Promise<VmItem> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${BASE}/api/title`, [
      ["id", String(id)],
      ["type", type],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return (j && j.item) || {};
}

export async function fetchSeasonEpisodes(
  providerContext: ProviderContext,
  id: string,
  season: number,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${BASE}/api/season`, [
      ["id", String(id)],
      ["season", String(season)],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return j && Array.isArray(j.episodes) ? j.episodes : [];
}

// ---------------------------------------------------------------------------
// TMDB proxy (keyless, nflixtv.cc) — genre rows only. Vumeto's own lists
// are small fixed sets without genre filtering, so genre catalog rows
// run on the same keyless TMDB proxy the Stellar provider uses.
// ---------------------------------------------------------------------------

export interface TmdbCard {
  id?: number | string;
  media_type?: string;
  title?: string;
  name?: string;
  poster_path?: string;
  backdrop_path?: string;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
}

export async function fetchDiscover(
  providerContext: ProviderContext,
  kind: string,
  genreId: number,
  page: number,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${PROXY}/api/tmdb/discover/${kind}`, [
      ["language", "en-US"],
      ["with_genres", String(genreId)],
      ["sort_by", "popularity.desc"],
      ["include_adult", "false"],
      ["page", String(Math.max(1, page || 1))],
    ]),
    proxyHeaders(providerContext),
    signal,
  );
  return j && Array.isArray(j.results) ? j.results : [];
}

// TMDB genre ids differ between the movie and TV catalogs for some
// genres (e.g. Action: movie 28 vs TV "Action & Adventure" 10759) —
// passing the movie id to discover/tv returns zero results.
export const GENRE_IDS: Record<string, { movie: number; tv: number }> = {
  action: { movie: 28, tv: 10759 },
  adventure: { movie: 12, tv: 10759 },
  animation: { movie: 16, tv: 16 },
  comedy: { movie: 35, tv: 35 },
  crime: { movie: 80, tv: 80 },
  documentary: { movie: 99, tv: 99 },
  drama: { movie: 18, tv: 18 },
  family: { movie: 10751, tv: 10751 },
  fantasy: { movie: 14, tv: 10765 },
  horror: { movie: 27, tv: 27 },
  mystery: { movie: 9648, tv: 9648 },
  romance: { movie: 10749, tv: 10749 },
  "science-fiction": { movie: 878, tv: 10765 },
  thriller: { movie: 53, tv: 53 },
  western: { movie: 37, tv: 37 },
};

// ---------------------------------------------------------------------------
// Link parsing / building
//
// Post links (detail):
//   https://vumeto.live/#/title/<movie|tv>/<id>?type=<movie|tv>
// Watch links (emitted by meta.ts / episodes.ts, consumed by stream.ts):
//   https://vumeto.live/watch/movie/<id>?title=...&year=...
//   https://vumeto.live/watch/tv/<id>/<season>/<episode>?title=...&year=...
// ---------------------------------------------------------------------------

export interface VmLink {
  kind: string; // "movie" | "tv" | ""
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
}

export function parseVmLink(link: string): VmLink {
  const out: VmLink = { kind: "", id: "", season: 0, episode: 0, title: "", year: "" };
  const raw = String(link || "");
  if (!raw) return out;

  const qIndex = raw.indexOf("?");
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const qs = qIndex >= 0 ? raw.slice(qIndex + 1) : "";
  if (qs) {
    const params = new URLSearchParams(qs);
    out.title = params.get("title") || "";
    out.year = params.get("year") || "";
    const s = parseInt(params.get("season") || "", 10);
    const e = parseInt(params.get("episode") || "", 10);
    if (!isNaN(s)) out.season = s;
    if (!isNaN(e)) out.episode = e;
  }

  const watch = path.match(/\/watch\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/);
  if (watch) {
    out.kind = watch[1];
    out.id = watch[2];
    if (watch[3]) out.season = parseInt(watch[3], 10) || out.season || 0;
    if (watch[4]) out.episode = parseInt(watch[4], 10) || out.episode || 0;
    return out;
  }

  const detail = path.match(/\/(movie|tv)\/(\d+)\/?$/);
  if (detail) {
    out.kind = detail[1];
    out.id = detail[2];
  }
  return out;
}

function titleQs(title: string, year: string): string {
  const params: Array<[string, string]> = [];
  if (title) params.push(["title", title]);
  if (year) params.push(["year", year]);
  return params.length ? `?${buildUrl("", params).slice(1)}` : "";
}

export function watchMovieLink(id: string, title: string, year: string): string {
  return `${BASE}/watch/movie/${id}${titleQs(title, year)}`;
}

export function watchEpisodeLink(
  id: string,
  season: number,
  episode: number,
  title: string,
  year: string,
): string {
  return `${BASE}/watch/tv/${id}/${season}/${episode}${titleQs(title, year)}`;
}

export function detailLink(kind: string, id: string): string {
  return `${BASE}/#/title/${kind}/${id}?type=${kind}`;
}

export function itemType(item: VmItem): string {
  if (item && item.type === "movie") return "movie";
  if (item && item.type === "tv") return "tv";
  return item && item.kind === "movies" ? "movie" : "tv";
}

export function itemToPost(item: VmItem): Post | null {
  if (!item) return null;
  const id = String(item.id || "");
  if (!id) return null;
  const title = String(item.title || "").trim();
  if (!title) return null;
  const type = itemType(item);
  return {
    title,
    link: detailLink(type, id),
    image: String(item.poster || item.backdrop || ""),
  };
}

export function cardToPost(card: TmdbCard, kind: string): Post | null {
  const id = String((card && card.id) || "");
  if (!id || (kind !== "movie" && kind !== "tv")) return null;
  const title = String((card && (card.title || card.name)) || "").trim();
  if (!title) return null;
  return {
    title,
    link: detailLink(kind, id),
    image: card.poster_path ? `https://image.tmdb.org/t/p/w500${card.poster_path}` : "",
  };
}
