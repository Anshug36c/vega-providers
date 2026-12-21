// Shared PirateXPlay helpers for the Vega provider.
//
// Site: https://piratexplay.cc (WordPress frontend; movie detail URLs
// /movies/<slug>-<year>-<tmdbId>, series /series/<slug>-season-<n>-<tmdbId>).
//
// The site's own players are an embed zoo (ravok.buzz via its iframe
// proxy, rubystm, abyssplayer, vidmoly, voe, ...) and its first-party
// /public/player links returned 410 from here — not resolvable from a
// JS provider runtime. So, like Stellar/Mapple, this provider is:
//   * Catalog rows scraped from piratexplay.cc's server-rendered
//     WordPress archive pages (/category/movie, /genre/action, ...),
//     which render full cards to plain HTTP clients.
//   * Detail / season data from a keyless TMDB proxy
//     (nflixtv.cc /api/tmdb/*), keyed by the TMDB ids in the site's
//     detail slugs.
//   * Streams resolved by the cross-provider fallback fleet in
//     stream.ts (Cyneva API + NFlixTV lanes, both TMDB-id keyed).
import { Post, ProviderContext } from "../types";

export const BASE = "https://piratexplay.cc";
export const PROXY = "https://nflixtv.cc";
export const IMG = "https://image.tmdb.org/t/p/w500";
export const IMG_BIG = "https://image.tmdb.org/t/p/w780";
export const IMG_STILL = "https://image.tmdb.org/t/p/w300";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=PirateXPlay";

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
// Post links are piratexplay.cc detail URLs (from WP archive cards):
//   https://piratexplay.cc/movies/<slug>-<year>-<tmdbId>
//   https://piratexplay.cc/series/<slug>-season-<n>-<tmdbId>
// The TMDB id is the last numeric group of the slug.
// Watch links (emitted by meta.ts / episodes.ts, consumed by stream.ts):
//   https://piratexplay.cc/watch/movie/<tmdbId>?title=...&year=...
//   https://piratexplay.cc/watch/tv/<tmdbId>/<season>/<episode>?title=...&year=...
// ---------------------------------------------------------------------------

export interface PxLink {
  kind: string; // "movie" | "tv" | ""
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
  path: string;
}

export function parsePxLink(link: string): PxLink {
  const out: PxLink = { kind: "", id: "", season: 0, episode: 0, title: "", year: "", path: "" };
  const raw = String(link || "");
  if (!raw) return out;

  const qIndex = raw.indexOf("?");
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  out.path = path;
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

  const detail = path.match(/\/(movies?|series|show)\/([^/]+)/);
  if (detail) {
    out.kind = detail[1] === "movie" || detail[1] === "movies" ? "movie" : "tv";
    const seasonM = detail[2].match(/-season-(\d+)/i);
    if (seasonM) out.season = parseInt(seasonM[1], 10) || 0;
    const nums = detail[2].match(/\d+/g) || [];
    out.id = nums.length ? nums[nums.length - 1] : "";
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
  return kind === "tv" ? `${BASE}/series/${id}` : `${BASE}/movies/${id}`;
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
// PirateXPlay SSR catalog cards (WordPress archives)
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

export function parseSsrCards(html: string, cheerio: any): Post[] {
  const $ = cheerio.load(html);
  const posts: Post[] = [];
  const seen = new Set<string>();

  // WordPress archive cards: <article class="post ..."> with
  // h2.entry-title, a .post-thumbnail img (TMDB poster) and a stretched
  // <a class="lnk-blk"> to the detail page.
  $('article.post').each((_: any, el: any) => {
    const wrap = $(el);
    const anchor = wrap.find("a.lnk-blk").first();
    const href = anchor.attr("href") || "";
    if (!href) return;
    let title = String(wrap.find("h2.entry-title").first().text() || "")
      .replace(/\s+/g, " ")
      .trim();
    const img = wrap.find("img").first();
    if (!title) {
      title = String(img.attr("alt") || "")
        .replace(/^Image\s+/i, "")
        .trim();
    }
    title = title.replace(/\s*\(\d{4}\)\s*$/, "").trim();
    if (!title) return;
    const link = absolutize(href.split("#")[0]);
    if (!link || seen.has(link)) return;
    seen.add(link);
    posts.push({
      title,
      link,
      image: absolutize(img.attr("src") || img.attr("data-src") || ""),
    });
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
