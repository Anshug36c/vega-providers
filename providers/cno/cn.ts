import { Post, ProviderContext } from "../types";

// Cno.to — keyless JSON API at /api/* (home/browse/search/movie/tv/
// season/episode). Playback sources come from the detail payloads:
// own HLS lanes at /api/s/<family>/... (master playlists whose
// variants are absolute or origin-relative URLs).

export const SITE = "https://cno.to";
export const API = "https://cno.to/api";
export const IMG = "https://image.tmdb.org/t/p";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

// Per-kind TMDB genre ids (several differ between movie and tv).
export const GENRE_IDS: Record<string, { movie?: number; tv?: number }> = {
  action: { movie: 28, tv: 10759 },
  adventure: { movie: 12, tv: 10759 },
  animation: { movie: 16, tv: 16 },
  comedy: { movie: 35, tv: 35 },
  crime: { movie: 80, tv: 80 },
  documentary: { movie: 99, tv: 99 },
  drama: { movie: 18, tv: 18 },
  family: { movie: 10751, tv: 10751 },
  fantasy: { movie: 14, tv: 10765 },
  horror: { movie: 27, tv: 9648 },
  mystery: { movie: 9648, tv: 9648 },
  romance: { movie: 10749, tv: 10749 },
  "science-fiction": { movie: 878, tv: 10765 },
  thriller: { movie: 53, tv: 9648 },
  western: { movie: 37, tv: 37 },
};

export type Kind = "movie" | "tv";

export function clean(s: unknown, max = 300): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

export function num(v: unknown): number {
  const n = typeof v === "string" ? Number(String(v).replace(/,/g, "")) : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function yearOf(d: unknown): string {
  const m = String(d ?? "").match(/\d{4}/);
  return m ? m[0] : "";
}

export function img(path: unknown, size = "w500"): string {
  const p = String(path ?? "");
  if (!p) return "";
  if (/^https?:\/\//i.test(p)) return p;
  return `${IMG}/${size}${p.startsWith("/") ? "" : "/"}${p}`;
}

export function titleOf(item: any): string {
  return String(item?.title || item?.name || "");
}

export function slugify(title: string): string {
  const s = String(title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "title";
}

export function isAnimeItem(item: any): boolean {
  const genres: string[] = Array.isArray(item?.genres)
    ? item.genres.map((g: any) => String(typeof g === "string" ? g : g?.name || ""))
    : [];
  return genres.includes("Animation") && String(item?.originalLanguage || "") === "ja";
}

export function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${SITE}/`,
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
  const res = await axios.get(url, {
    headers,
    signal,
    timeout,
    responseType: "text",
    validateStatus: () => true,
  });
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
// cno.to /api catalog endpoints (keyless)
// ---------------------------------------------------------------------------

export async function fetchHome(providerContext: ProviderContext, signal?: AbortSignal): Promise<any> {
  return fetchJsonUrl(providerContext, `${API}/home`, apiHeaders(providerContext), signal);
}

export async function fetchBrowse(
  providerContext: ProviderContext,
  kind: Kind,
  sort: string,
  page = 1,
  genreId?: number,
  signal?: AbortSignal,
): Promise<any[]> {
  const pairs: Array<[string, string]> = [
    ["type", kind],
    ["sort", sort],
    ["page", String(page)],
  ];
  if (genreId) pairs.push(["genre", String(genreId)]);
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/browse`, pairs),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.results) ? j.results : [];
}

export async function fetchSearch(
  providerContext: ProviderContext,
  query: string,
  page = 1,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/search`, [
      ["q", query],
      ["type", "all"],
      ["page", String(page)],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.results) ? j.results : [];
}

export async function fetchMovie(
  providerContext: ProviderContext,
  id: string | number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/movie/${id}`,
    apiHeaders(providerContext),
    signal,
  );
  return j && typeof j === "object" ? j : {};
}

export async function fetchShow(
  providerContext: ProviderContext,
  id: string | number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/tv/${id}`,
    apiHeaders(providerContext),
    signal,
  );
  return j && typeof j === "object" ? j : {};
}

export async function fetchSeason(
  providerContext: ProviderContext,
  tvId: string | number,
  season: number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/tv/${tvId}/season/${season}`,
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.episodes) ? j.episodes : [];
}

export async function fetchEpisode(
  providerContext: ProviderContext,
  tvId: string | number,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/tv/${tvId}/episode/${season}/${episode}`,
    apiHeaders(providerContext),
    signal,
  );
  return j && typeof j === "object" ? j : {};
}

// ---------------------------------------------------------------------------
// Link helpers. Detail links mirror the site's own routes
// (/movie/<id>-<slug>, /show/<id>-<slug>); watch links follow the
// site's /watch/... pattern. stream.ts keys playback purely off the
// TMDB id + kind/season/episode, so no metadata rides along.
// ---------------------------------------------------------------------------

export function detailsLink(kind: Kind, id: number, title = ""): string {
  return `${SITE}/${kind === "movie" ? "movie" : "show"}/${id}-${slugify(title)}`;
}

export function watchMovieLink(id: string | number): string {
  return `${SITE}/watch/movie/${id}`;
}

export function watchEpisodeLink(id: string | number, season: number, episode: number): string {
  return `${SITE}/watch/tv/${id}/${season || 1}/${episode || 1}`;
}

export interface CnParsed {
  kind: Kind | "";
  id: string;
  season: number;
  episode: number;
}

export function parseCnLink(link: string): CnParsed {
  const s = String(link || "");
  const out: CnParsed = { kind: "", id: "", season: 0, episode: 0 };
  const m = s.match(/\/(movie|show|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/);
  if (m) {
    out.kind = m[1] === "movie" ? "movie" : "tv";
    out.id = m[2];
    out.season = m[3] ? parseInt(m[3], 10) || 0 : 0;
    out.episode = m[4] ? parseInt(m[4], 10) || 0 : 0;
  }
  return out;
}

export function cardToPost(item: any): Post | null {
  if (!item || typeof item !== "object") return null;
  const id = Number(item.id);
  const title = titleOf(item).trim();
  if (!id || !title) return null;
  const kind: Kind = String(item.type || "") === "tv" ? "tv" : "movie";
  const image = img(item.poster, "w500") || img(item.backdrop, "w342");
  return {
    title,
    link: detailsLink(kind, id, title),
    image,
  };
}
