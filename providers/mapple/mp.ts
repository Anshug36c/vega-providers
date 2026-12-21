// Shared Mapple helpers for the Vega provider.
//
// Site: https://mapple.fun (Next.js frontend, TMDB-backed catalog;
// detail URLs /movie/<tmdbId>, /tv/<tmdbId>, watch pages
// /watch/movie/<tmdbId>, /watch/tv/<tmdbId>/<season>/<episode>).
//
// Mapple's own player servers (its encrypted-session player and the
// VidFast/Vidlink/Videasy embeds) sit behind browser-verification /
// WASM anti-bot checks a Vega provider cannot pass, so — like
// Stellar — this provider is built as:
//   * Catalog rows parsed from mapple.fun's server-rendered pages
//     (TMDB result objects embedded in the RSC flight payload of
//     /movie/popular, /tv/top-rated, discover pages, ...).
//   * Detail / season / search / genre data from a keyless TMDB proxy
//     (nflixtv.cc /api/tmdb/*), keyed by the same TMDB ids mapple uses.
//   * Streams resolved by the cross-provider fallback fleet in
//     stream.ts (Cyneva API + NFlixTV lanes, both TMDB-id keyed).
import { Post, ProviderContext } from "../types";

export const BASE = "https://mapple.fun";
export const PROXY = "https://nflixtv.cc";
export const IMG = "https://image.tmdb.org/t/p/w500";
export const IMG_BIG = "https://image.tmdb.org/t/p/w780";
export const IMG_STILL = "https://image.tmdb.org/t/p/w300";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Mapple";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function ssrHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/`,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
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

async function fetchTextUrl(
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

async function fetchJsonUrl(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<any> {
  const text = await fetchTextUrl(providerContext, url, headers, signal);
  return text ? JSON.parse(text) : {};
}

// ---------------------------------------------------------------------------
// TMDB proxy (keyless, nflixtv.cc) — detail / season / search / discover
// ---------------------------------------------------------------------------

export async function fetchTmdb(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<any> {
  const all: Array<[string, string]> = [["language", "en-US"], ...params];
  return fetchJsonUrl(
    providerContext,
    buildUrl(`${PROXY}/api/tmdb${path}`, all),
    proxyHeaders(providerContext),
    signal,
  );
}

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

export async function fetchDetail(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchTmdb(
    providerContext,
    `/${kind}/${encodeURIComponent(id)}`,
    [["append_to_response", "external_ids,credits"]],
    signal,
  );
}

export async function fetchSeason(
  providerContext: ProviderContext,
  id: string,
  season: number,
  signal?: AbortSignal,
): Promise<any> {
  return fetchTmdb(
    providerContext,
    `/tv/${encodeURIComponent(id)}/season/${season}`,
    [],
    signal,
  );
}

export async function fetchSearch(
  providerContext: ProviderContext,
  query: string,
  page: number,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const j = await fetchTmdb(
    providerContext,
    `/search/multi`,
    [
      ["query", query],
      ["include_adult", "false"],
      ["page", String(Math.max(1, page || 1))],
    ],
    signal,
  );
  return j && Array.isArray(j.results) ? j.results : [];
}

export async function fetchDiscover(
  providerContext: ProviderContext,
  kind: string,
  genreId: number,
  page: number,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const j = await fetchTmdb(
    providerContext,
    `/discover/${kind}`,
    [
      ["with_genres", String(genreId)],
      ["sort_by", "popularity.desc"],
      ["include_adult", "false"],
      ["page", String(Math.max(1, page || 1))],
    ],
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
// Post links (from mapple SSR cards or our own search/genre rows):
//   https://mapple.fun/movie/<tmdbId>
//   https://mapple.fun/tv/<tmdbId>
// Watch links (emitted by meta.ts / episodes.ts, consumed by stream.ts):
//   https://mapple.fun/watch/movie/<id>?title=...&year=...
//   https://mapple.fun/watch/tv/<id>/<season>/<episode>?title=...&year=...
// ---------------------------------------------------------------------------

export interface MpLink {
  kind: string; // "movie" | "tv" | ""
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
}

export function parseMpLink(link: string): MpLink {
  const out: MpLink = { kind: "", id: "", season: 0, episode: 0, title: "", year: "" };
  const raw = String(link || "");
  if (!raw) return out;

  const qIndex = raw.indexOf("?");
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const qs = qIndex >= 0 ? raw.slice(qIndex + 1) : "";
  if (qs) {
    const params = new URLSearchParams(qs);
    out.title = params.get("title") || "";
    out.year = params.get("year") || "";
  }

  const watch = path.match(/\/watch\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/);
  if (watch) {
    out.kind = watch[1];
    out.id = watch[2];
    out.season = watch[3] ? parseInt(watch[3], 10) || 0 : 0;
    out.episode = watch[4] ? parseInt(watch[4], 10) || 0 : 0;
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
  return `${BASE}/${kind}/${id}`;
}

export function cardToPost(card: TmdbCard, kind: string): Post | null {
  const id = String((card && card.id) || "");
  if (!id || (kind !== "movie" && kind !== "tv")) return null;
  const title = String((card && (card.title || card.name)) || "").trim();
  if (!title) return null;
  return {
    title,
    link: detailLink(kind, id),
    image: card.poster_path ? `${IMG}${card.poster_path}` : "",
  };
}

// ---------------------------------------------------------------------------
// Mapple SSR catalog cards (RSC flight data)
//
// Mapple's list pages are client-rendered grids, but the server still
// embeds the full TMDB result objects in the RSC flight payload of
// the HTML (<script>self.__next_f.push(...)). We unescape the payload
// (" -> ") and recover one card per TMDB object: objects are
// contiguous in TMDB field order (id < poster_path < title|name), so
// each card is parsed from the span starting at its "id" up to the
// next object's id — fields are never borrowed from neighbours.
// ---------------------------------------------------------------------------

export function parseFlightCards(html: string, kind: string): Post[] {
  const h = String(html || "").replace(/\\"/g, '"');
  const posts: Post[] = [];
  const seen = new Set<string>();
  const idRe = /"id":(\d+)/g;
  const hits: Array<{ id: string; at: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = idRe.exec(h)) !== null) hits.push({ id: m[1], at: m.index });
  for (let i = 0; i < hits.length; i++) {
    const { id, at } = hits[i];
    if (seen.has(id)) continue;
    const end =
      i + 1 < hits.length ? hits[i + 1].at : Math.min(h.length, at + 4000);
    if (end - at > 6000) continue;
    const span = h.slice(at, end);
    const tm =
      span.match(/"title":"((?:[^"\\]|\\.)*)"/) ||
      span.match(/"name":"((?:[^"\\]|\\.)*)"/);
    if (!tm) continue;
    const title = tm[1].replace(/\\n/g, " ").replace(/\s+/g, " ").trim();
    if (!title) continue;
    const pm = span.match(/"poster_path":"([^"]+)"/);
    seen.add(id);
    posts.push({
      title,
      link: detailLink(kind, id),
      image: pm ? `${IMG}${pm[1]}` : "",
    });
  }
  return posts;
}

export async function fetchSsrPosts(
  providerContext: ProviderContext,
  path: string,
  kind: string,
  signal?: AbortSignal,
): Promise<Post[]> {
  const html = await fetchTextUrl(
    providerContext,
    `${BASE}${path}`,
    ssrHeaders(providerContext),
    signal,
  );
  if (!html) return [];
  return parseFlightCards(html, kind);
}
