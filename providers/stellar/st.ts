// Shared Stellar helpers for the Vega provider.
//
// Site: https://stellar.rip (Next.js SSR frontend, TMDB-backed catalog;
// detail URLs /en/movie/<tmdbId>-<slug>, /en/tv/<tmdbId>-<slug>).
//
// IMPORTANT — stellar.rip's own APIs sit behind Cloudflare Turnstile
// "browser verification": /api/tmdb/*, /api/ui/session and
// /api/ui/playback all return 403 TURNSTILE_REQUIRED to non-browser
// clients (verified Dec 2026). A Vega provider executes no browser JS
// and cannot solve Turnstile, so this provider is built as:
//   * Catalog rows scraped from stellar.rip's server-rendered HTML
//     pages (/en/movie/popular, /en/trending/tv, /en/4k-contents, ...),
//     which render full media cards to plain HTTP clients.
//   * Detail / season / search / genre data from a keyless TMDB proxy
//     (nflixtv.cc /api/tmdb/*), keyed by the same TMDB ids stellar
//     uses in its URLs.
//   * Streams resolved by the cross-provider fallback fleet in
//     stream.ts (Cyneva API + NFlixTV lanes, both TMDB-id keyed).
import { Post, ProviderContext } from "../types";

export const BASE = "https://stellar.rip";
export const PROXY = "https://nflixtv.cc";
export const IMG = "https://image.tmdb.org/t/p/w500";
export const IMG_BIG = "https://image.tmdb.org/t/p/w780";
export const IMG_STILL = "https://image.tmdb.org/t/p/w300";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Stellar";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function ssrHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/en`,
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
// Post links (from stellar SSR cards or our own search/genre rows):
//   https://stellar.rip/en/movie/<id>-<slug>   (slug optional)
//   https://stellar.rip/en/tv/<id>-<slug>
// Watch links (emitted by meta.ts / episodes.ts, consumed by stream.ts):
//   https://stellar.rip/en/watch/movie/<id>?title=...&year=...
//   https://stellar.rip/en/watch/tv/<id>/<season>/<episode>?title=...&year=...
// ---------------------------------------------------------------------------

export interface StLink {
  kind: string; // "movie" | "tv" | ""
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
}

export function parseStLink(link: string): StLink {
  const out: StLink = { kind: "", id: "", season: 0, episode: 0, title: "", year: "" };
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

  const watch = path.match(/\/(?:en\/)?watch\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/);
  if (watch) {
    out.kind = watch[1];
    out.id = watch[2];
    out.season = watch[3] ? parseInt(watch[3], 10) || 0 : 0;
    out.episode = watch[4] ? parseInt(watch[4], 10) || 0 : 0;
    return out;
  }

  const detail = path.match(/\/(?:en\/)?(movie|tv)\/(\d+)(?:-[^/]*)?\/?$/);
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
  return `${BASE}/en/watch/movie/${id}${titleQs(title, year)}`;
}

export function watchEpisodeLink(
  id: string,
  season: number,
  episode: number,
  title: string,
  year: string,
): string {
  return `${BASE}/en/watch/tv/${id}/${season}/${episode}${titleQs(title, year)}`;
}

export function detailLink(kind: string, id: string): string {
  return `${BASE}/en/${kind}/${id}`;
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
// Stellar SSR catalog cards
//
// Server-rendered media cards look like:
//   <div class="group/media-card ...">
//     <img alt="<Title>" src="https://image.tmdb.org/t/p/w500/...">
//     <div ...overlay...>
//       <a aria-label="Details: <Title>" href="/en/movie/<id>-<slug>">...
//       <a aria-label="Play ..." href="/en/watch/movie/<id>-<slug>">...
// ---------------------------------------------------------------------------

function absolutize(src: string): string {
  const s = String(src || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.indexOf("//") === 0) return `https:${s}`;
  if (s.indexOf("/") === 0) return `${BASE}${s}`;
  return s;
}

function hrefKindId(href: string): { kind: string; id: string } {
  const m = String(href || "").match(/\/(?:en\/)?(movie|tv)\/(\d+)(?:-[^/]*)?(?:[/?#]|$)/);
  if (!m) return { kind: "", id: "" };
  return { kind: m[1], id: m[2] };
}

export function parseSsrCards(html: string, cheerio: any): Post[] {
  const $ = cheerio.load(html);
  const posts: Post[] = [];
  const seen = new Set<string>();

  const push = (href: string, title: string, image: string) => {
    const { kind, id } = hrefKindId(href);
    const t = String(title || "").trim();
    if (!kind || !id || !t) return;
    const key = `${kind}/${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    posts.push({
      title: t,
      link: absolutize(href.split("#")[0]),
      image: absolutize(image),
    });
  };

  // Primary: structured media cards.
  $('div[class*="group/media-card"]').each((_: any, el: any) => {
    const wrap = $(el);
    const anchor = wrap.find('a[aria-label^="Details: "]').first();
    const href = anchor.attr("href") || "";
    if (!href) return;
    const img = wrap.find("img").first();
    const title =
      img.attr("alt") ||
      String(anchor.attr("aria-label") || "").replace(/^Details:\s*/, "");
    push(href, title, img.attr("src") || "");
  });

  // Fallback: any Details anchors outside structured cards.
  $('a[aria-label^="Details: "]').each((_: any, el: any) => {
    const anchor = $(el);
    const href = anchor.attr("href") || "";
    if (!href) return;
    const card = anchor.closest('div[class*="group/media-card"]');
    const imgSrc =
      card && card.length ? card.find("img").first().attr("src") || "" : "";
    push(href, String(anchor.attr("aria-label") || "").replace(/^Details:\s*/, ""), imgSrc);
  });

  return posts;
}

export async function fetchSsrPosts(
  providerContext: ProviderContext,
  path: string,
  signal?: AbortSignal,
): Promise<Post[]> {
  const { cheerio } = providerContext;
  const html = await fetchTextUrl(
    providerContext,
    `${BASE}${path}`,
    ssrHeaders(providerContext),
    signal,
  );
  if (!html) return [];
  return parseSsrCards(html, cheerio);
}
