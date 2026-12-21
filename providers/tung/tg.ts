import { Post, ProviderContext } from "../types";

// TungTube (media.tung.download) — keyless JSON API for catalog
// (home/browse/search/title/season/genres). Playback is pass-gated:
// /api/streams/* and POST /api/play require the tt_bp cookie minted
// by GET /api/pass (which itself demands the tt_js=1 bot-guard
// cookie the site's pwa.js sets). A 403 with header
// "x-tt-pass: renew" means the pass expired — fetch a fresh one and
// repeat the request, exactly like the site's own fetch wrapper.

export const SITE = "https://media.tung.download";
export const API = "https://media.tung.download/api";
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
  const lang = String(item?.original_language || item?.originalLanguage || "");
  return genres.includes("Animation") && lang === "ja";
}

export function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${SITE}/`,
    Accept: "application/json",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    Cookie: "tt_js=1",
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
// Pass cookie (tt_bp) minted by GET /api/pass. The site fetches it
// once every 20 days; passes live 30 days. Cached in-module — a fresh
// module (app restart) simply fetches a new one.
// ---------------------------------------------------------------------------

let passCache: { cookie: string; at: number } | null = null;
let passInflight: Promise<string> | null = null;

export async function getPassCookie(
  providerContext: ProviderContext,
  force = false,
  signal?: AbortSignal,
): Promise<string> {
  const now = Date.now();
  if (!force && passCache && passCache.cookie && now - passCache.at < 20 * 864e5) {
    return passCache.cookie;
  }
  // Coalesce concurrent mints (the five /play posts all ask at once on
  // a cold cache). A force-renew caller accepts the in-flight result
  // only if it actually refreshed the cache while we waited.
  const entryAt = passCache ? passCache.at : 0;
  if (passInflight) {
    try {
      await passInflight;
    } catch {}
    if (passCache && passCache.cookie && passCache.at !== entryAt) {
      return passCache.cookie;
    }
    if (!force && passCache && passCache.cookie && Date.now() - passCache.at < 20 * 864e5) {
      return passCache.cookie;
    }
    if (passInflight) {
      // Another caller minted meanwhile and cleared/replaced it; if
      // still in flight after our await, fall through and mint.
    }
  }
  const p = (async (): Promise<string> => {
    try {
      const res = await providerContext.axios.get(`${API}/pass`, {
        headers: {
          ...apiHeaders(providerContext),
          "Cache-Control": "no-store",
        },
        signal,
        timeout: 15000,
        responseType: "text",
        validateStatus: () => true,
      });
      const sc: any = (res as any)?.headers?.["set-cookie"];
      const list: string[] = Array.isArray(sc) ? sc : sc ? [String(sc)] : [];
      for (const c of list) {
        const m = String(c).match(/tt_bp=[^;]+/);
        if (m) {
          passCache = { cookie: m[0], at: Date.now() };
          return m[0];
        }
      }
    } catch (e) {
      // fall through to the cached value / empty
    }
    return passCache ? passCache.cookie : "";
  })();
  passInflight = p;
  try {
    return await p;
  } finally {
    if (passInflight === p) passInflight = null;
  }
}

export function passHeaders(
  providerContext: ProviderContext,
  cookie: string,
): Record<string, string> {
  return {
    ...apiHeaders(providerContext),
    Cookie: cookie ? `tt_js=1; ${cookie}` : "tt_js=1",
  };
}

// ---------------------------------------------------------------------------
// media.tung.download /api catalog endpoints (keyless)
// ---------------------------------------------------------------------------

export async function fetchHome(providerContext: ProviderContext, signal?: AbortSignal): Promise<any> {
  return fetchJsonUrl(providerContext, `${API}/home`, apiHeaders(providerContext), signal);
}

export async function fetchBrowse(
  providerContext: ProviderContext,
  kind: Kind,
  page = 1,
  genreId?: number,
  lang?: string,
  signal?: AbortSignal,
): Promise<any[]> {
  const pairs: Array<[string, string]> = [["page", String(page)]];
  if (genreId) pairs.push(["genre", String(genreId)]);
  if (lang) pairs.push(["lang", lang]);
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/browse/${kind}`, pairs),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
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
      ["page", String(page)],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Array.isArray(j?.results) ? j.results : [];
}

export async function fetchTitle(
  providerContext: ProviderContext,
  kind: Kind,
  id: string | number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/title/${kind}/${id}`,
    apiHeaders(providerContext),
    signal,
  );
  return j && typeof j === "object" ? j : {};
}

export async function fetchSeasonEpisodes(
  providerContext: ProviderContext,
  tvId: string | number,
  season: number,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await fetchJsonUrl(
    providerContext,
    `${API}/season/${tvId}/${season}`,
    apiHeaders(providerContext),
    signal,
  );
  if (Array.isArray(j)) return j;
  return Array.isArray(j?.episodes) ? j.episodes : [];
}

// ---------------------------------------------------------------------------
// Link helpers. Detail links mirror the site's own /title/<kind>/<id>
// route; watch links follow the site's /watch/... pattern. stream.ts
// keys playback purely off the TMDB id + kind/season/episode, so no
// metadata rides along.
// ---------------------------------------------------------------------------

export function detailsLink(kind: Kind, id: number): string {
  return `${SITE}/title/${kind}/${id}`;
}

export function watchMovieLink(id: string | number): string {
  return `${SITE}/watch/movie/${id}`;
}

export function watchEpisodeLink(id: string | number, season: number, episode: number): string {
  return `${SITE}/watch/tv/${id}/${season || 1}/${episode || 1}`;
}

export interface TgParsed {
  kind: Kind | "";
  id: string;
  season: number;
  episode: number;
}

export function parseTgLink(link: string): TgParsed {
  const s = String(link || "");
  const out: TgParsed = { kind: "", id: "", season: 0, episode: 0 };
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
    link: detailsLink(kind, id),
    image,
  };
}
