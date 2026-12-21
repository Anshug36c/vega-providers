import { Post, ProviderContext } from "../types";

// Site: https://kaizoku.site — anime (AniList/MAL-backed catalog),
// movies & TV (TMDB-backed). Everything runs on its keyless JSON API
// at api.kaizoku.site:
//   GET  /api/catalog/<trending|popular|top-rated|upcoming|airing|
//        popular-this-season|most-favorite>?kind=&page=&perPage=
//   GET  /api/catalog/discover?kind=&page=&genres=<name>|genreId=<tmdbId>
//   GET  /api/catalog/search?q=&kind=all&page=
//   GET  /api/catalog/<kind>/<id>            (detail; anime id = slug)
//   GET  /api/catalog/tv/<id>/season/<n>     (episodes)
//   GET  /api/streams/anime/episodes/<slug>  (episodes)
//   POST /api/streams/movies/sources/<tmdbId>/resolve?sourceResponse=json
//        body {play:<uuid>, type, season?, episode?}  (fresh play id per attempt)
//   POST /api/streams/anime/sources/<slug>/resolve?sourceResponse=json
//        body {episode, audio:"sub"|"dub"}
// Stream URLs come back proxied (proxy.kaizoku.site / oppai.raildock.dev)
// with the upstream headers embedded in the proxy token, so they play
// as-is with no extra headers.
//
// Link scheme (opaque to the app):
//   detail: /anime/<slug>            /movie/<tmdbId>   /show/<tmdbId>
//   watch:  /watch/anime/<slug>/<ep>
//           /watch/movie/<tmdbId>
//           /watch/show/<tmdbId>/<season>/<episode>   (?title=&year=)

export const BASE = "https://kaizoku.site";
export const API = "https://api.kaizoku.site";

export const NO_IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='450'%3E%3Crect width='300' height='450' fill='%23111827'/%3E%3Ctext x='50%25' y='50%25' fill='%23fbbf24' font-family='Arial' font-size='30' font-weight='bold' text-anchor='middle'%3EKaizoku%3C/text%3E%3C/svg%3E";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  const ch: any = (providerContext as any).commonHeaders || {};
  return {
    ...ch,
    "User-Agent": DESKTOP_UA,
    Accept: "application/json",
    Origin: BASE,
    Referer: `${BASE}/`,
  };
}

function parseJsonData(data: any): any {
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch (e) {
      return null;
    }
  }
  return data ?? null;
}

function buildUrl(path: string, params?: Record<string, string>): string {
  if (!params) return `${API}${path}`;
  const qs = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
    .join("&");
  return qs ? `${API}${path}?${qs}` : `${API}${path}`;
}

export async function apiGetJson(
  providerContext: ProviderContext,
  path: string,
  params?: Record<string, string>,
  signal?: AbortSignal,
  timeoutMs = 30000,
): Promise<any> {
  // One retry on transient failures: the catalog API intermittently
  // 504s (popular-movie especially) and resets under burst load.
  let last: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res: any = await providerContext.axios.get(buildUrl(path, params), {
        headers: apiHeaders(providerContext),
        signal,
        timeout: timeoutMs,
        validateStatus: () => true,
      });
      last = parseJsonData(res && res.data);
      if (Number(res && res.status) < 500) return last;
    } catch (e) {
      last = null;
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  return last;
}

export async function apiPostJson(
  providerContext: ProviderContext,
  path: string,
  body: any,
  signal?: AbortSignal,
  timeoutMs = 90000,
): Promise<any> {
  const res: any = await providerContext.axios.post(buildUrl(path), body, {
    headers: { ...apiHeaders(providerContext), "Content-Type": "application/json" },
    signal,
    timeout: timeoutMs,
    validateStatus: () => true,
  });
  return parseJsonData(res && res.data);
}

// GET a catalog list endpoint; returns the results array (or []).
export async function fetchListItems(
  providerContext: ProviderContext,
  path: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await apiGetJson(providerContext, path, params, signal);
  const results = j && j.data && j.data.results;
  return Array.isArray(results) ? results : [];
}

export async function fetchDetailJson(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  signal?: AbortSignal,
): Promise<any> {
  const j = await apiGetJson(
    providerContext,
    `/api/catalog/${kind}/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
  return j && j.data && typeof j.data === "object" ? j.data : null;
}

export function stripHtml(s: string): string {
  return String(s || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export interface KzLink {
  kind: string; // "anime" | "movie" | "tv"
  id: string; // tmdb id (movie/tv) or "" for anime
  slug: string; // anime slug
  season: number;
  episode: number;
  title: string;
  year: string;
}

const KIND_MAP: Record<string, string> = { anime: "anime", movie: "movie", show: "tv" };

function qsVal(search: string, key: string): string {
  const m = String(search || "").match(new RegExp(`(?:^|[?&])${key}=([^&]*)`));
  if (!m) return "";
  try {
    return decodeURIComponent(m[1].replace(/\+/g, " "));
  } catch (e) {
    return m[1];
  }
}

export function parseKzLink(link: string): KzLink {
  const out: KzLink = { kind: "", id: "", slug: "", season: 0, episode: 0, title: "", year: "" };
  const raw = String(link || "");
  let path = raw;
  let search = "";
  try {
    const u = new URL(raw);
    path = u.pathname;
    search = u.search || "";
  } catch (e) {
    const qi = raw.indexOf("?");
    if (qi >= 0) {
      path = raw.slice(0, qi);
      search = raw.slice(qi);
    }
  }
  out.title = qsVal(search, "title");
  out.year = qsVal(search, "year");

  const watch = path.match(/\/watch\/(anime|movie|show)\/([^/]+?)(?:\/(\d+)(?:\/(\d+))?)?\/?$/);
  if (watch) {
    out.kind = KIND_MAP[watch[1]] || watch[1];
    if (out.kind === "anime") {
      out.slug = watch[2];
      out.episode = Number(watch[3]) || 0;
    } else {
      out.id = watch[2];
      out.season = Number(watch[3]) || 0;
      out.episode = Number(watch[4]) || 0;
    }
    return out;
  }

  const anime = path.match(/\/anime\/([^/]+?)\/?$/);
  if (anime) {
    out.kind = "anime";
    out.slug = anime[1];
    return out;
  }
  const movie = path.match(/\/movie\/(\d+)\/?$/);
  if (movie) {
    out.kind = "movie";
    out.id = movie[1];
    return out;
  }
  const show = path.match(/\/show\/(\d+)\/?$/);
  if (show) {
    out.kind = "tv";
    out.id = show[1];
    return out;
  }
  return out;
}

function titleQs(title: string, year: string): string {
  const parts: string[] = [];
  if (title) parts.push(`title=${encodeURIComponent(title)}`);
  if (year) parts.push(`year=${encodeURIComponent(year)}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function detailLink(kind: string, id: string, slug?: string): string {
  if (kind === "anime") return `${BASE}/anime/${slug || id}`;
  if (kind === "movie") return `${BASE}/movie/${id}`;
  return `${BASE}/show/${id}`;
}

export function watchMovieLink(id: string, title: string, year: string): string {
  return `${BASE}/watch/movie/${id}${titleQs(title, year)}`;
}

export function watchShowLink(
  id: string,
  season: number,
  episode: number,
  title: string,
  year: string,
): string {
  return `${BASE}/watch/show/${id}/${season}/${episode}${titleQs(title, year)}`;
}

export function watchAnimeLink(slug: string, episode: number, title: string, year: string): string {
  return `${BASE}/watch/anime/${slug}/${episode}${titleQs(title, year)}`;
}

// ---------------------------------------------------------------------------
// Catalog cards -> posts
// ---------------------------------------------------------------------------

export function cardToPost(item: any): Post | null {
  if (!item || typeof item !== "object") return null;
  if (item.isAdult) return null;
  const kind = String(item.kind || "");
  const id = String(item.id || "");
  const slug = String(item.slug || "");
  if (!id && !slug) return null;
  const t = item.title || {};
  const title = String(
    (typeof t === "string" ? t : t.primary || t.english || t.original || "") || "",
  ).trim();
  if (!title) return null;
  return {
    title,
    link: detailLink(kind, id, slug),
    image: String(item.posterUrl || ""),
  };
}

export function itemsToPosts(items: any[]): Post[] {
  const out: Post[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(items) ? items : []) {
    const post = cardToPost(item);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    out.push(post);
  }
  return out;
}

// Fresh v4-shaped id for a movie/tv resolve attempt (the API tracks
// attempts per play id; reuse leads to EXHAUSTED/409 responses).
export function newPlayId(): string {
  const hex = (n: number): string => {
    let s = "";
    for (let i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
    return s;
  };
  const variant = "89ab"[Math.floor(Math.random() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}
