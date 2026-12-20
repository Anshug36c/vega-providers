import { Post, ProviderContext } from "../types";

// ZXCStream (zxcstream.com) — keyless first-party TMDB catalog proxy at
// /database/*, playback through the site's embedded vidstuck.cc player
// backend (handshake implemented in stream.ts + crypto.ts).

export const SITE = "https://zxcstream.com";
export const API = "https://zxcstream.com/database";
export const IMG = "https://image.tmdb.org/t/p";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

// Primary embed host (zxcstream.com "Main Server") and Backup I host
// (same obfuscated player backend on both).
export const PLAYER_BASE = "https://vidstuck.cc";
export const PLAYER_BASE2 = "https://zxcstream.cc";

export const STFU_PASS = "7f4c9e2a81d63b05c4f7a9e8126d3b50e1a8c7f23d9465ab0c6e9f1d4a7b832c";
export const LINK_KEY = "33f073c55f6d79123165c2153a4cd578";

// Obfuscated merryxmas /backend/servers handshake parameter keys
// (recovered from the vidstuck player bundle).
export const K = {
  id: "a8f31c9e72d64b05f31a3eb10",
  type: "2be46843503e19d234a337b548c610",
  path: "c8a35f71e20f34a3c6e73429d5310",
  ts: "7c4e91b2d8f536033ae6185f306",
  token: "e2a76d4c91b338430d9c523b8406",
  title: "9f3b72d1c6e853402b9e43c6583f20",
  year: "b6d28f41a94c70e34a926b310",
  date: "a4d82f1eb79af246c8154e720",
  season: "3e8a51d34cf9443e5f7293c410",
  episode: "f1c74b392a8831f5a729b640d",
  latest: "59df6034341a6e9d33435c728f410",
  imdb: "6d2f91a534ea6334d1f82e3745c10",
} as const;

// Internal vidstuck server groups -> display names (player bundle lists).
export const PLAYER_GROUPS: { id: string; name: string }[] = [
  { id: "orion", name: "Orion" },
  { id: "daedalus", name: "Daedalus" },
  { id: "andromeda", name: "Andromeda" },
  { id: "ursa", name: "Ursa" },
  { id: "atlas", name: "Atlas" },
  { id: "milkyway", name: "Milky Way" },
  { id: "aquarius", name: "Aquarius" },
];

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
  return String(item?.title || item?.name || item?.original_title || item?.original_name || "");
}

export function mediaTypeOf(item: any, fallback: Kind): Kind {
  const mt = String(item?.media_type || "").toLowerCase();
  if (mt === "movie" || mt === "tv") return mt;
  if (item && ("first_air_date" in item || "number_of_seasons" in item)) return "tv";
  return fallback;
}

export function isAnimeItem(item: any): boolean {
  const ids: number[] = Array.isArray(item?.genre_ids)
    ? item.genre_ids
    : Array.isArray(item?.genres)
      ? item.genres.map((g: any) => g?.id)
      : [];
  if (ids.includes(16)) {
    const lang = String(item?.original_language || "");
    const country = String(item?.origin_country?.[0] || "");
    if (lang === "ja" || country === "JP") return true;
  }
  return false;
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
// zxcstream.com/database catalog API (keyless)
// ---------------------------------------------------------------------------

export async function fetchDiscover(
  providerContext: ProviderContext,
  kind: Kind,
  params: Record<string, string>,
  page = 1,
  signal?: AbortSignal,
): Promise<any[]> {
  const pairs: Array<[string, string]> = [
    ["page", String(page)],
    ["language", "en"],
    ...Object.entries(params),
  ];
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/discover/${kind}`, pairs),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.results) ? j.results : [];
}

export async function fetchTrending(
  providerContext: ProviderContext,
  media: "all" | "movie" | "tv",
  window: "day" | "week" = "week",
  page = 1,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/trending/${media}/${window}`, [
      ["page", String(page)],
      ["language", "en"],
    ]),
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
    buildUrl(`${API}/search/multi`, [
      ["query", query],
      ["page", String(page)],
      ["language", "en"],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.results) ? j.results : [];
}

export async function fetchDetails(
  providerContext: ProviderContext,
  kind: Kind,
  id: string | number,
  signal?: AbortSignal,
): Promise<any> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/details/${kind}/${id}`, [
      ["image", "1"],
      ["recommendation", "1"],
      ["cast", "1"],
      ["language", "en"],
    ]),
    apiHeaders(providerContext),
    signal,
  );
  return j && typeof j === "object" ? j : {};
}

// TV details on /database omit imdb_id entirely (movies include it), so
// fall back to the keyless TMDB proxy used by the sister providers.
export async function fetchImdbId(
  providerContext: ProviderContext,
  kind: Kind,
  id: string | number,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const j = await fetchJsonUrl(
      providerContext,
      buildUrl(`https://nflixtv.cc/api/tmdb/${kind}/${id}`, [
        ["append_to_response", "external_ids"],
      ]),
      {
        ...(providerContext.commonHeaders || {}),
        "User-Agent": BROWSER_UA,
        Referer: "https://nflixtv.cc/",
        Accept: "application/json",
      },
      signal,
    );
    return String(j?.external_ids?.imdb_id || j?.imdb_id || "");
  } catch (e) {
    return "";
  }
}

export async function fetchSeasonEpisodes(
  providerContext: ProviderContext,
  tvId: string | number,
  season: number,
  signal?: AbortSignal,
): Promise<any[]> {
  const j = await fetchJsonUrl(
    providerContext,
    buildUrl(`${API}/season/${tvId}/${season}`, [["language", "en"]]),
    apiHeaders(providerContext),
    signal,
  );
  return Array.isArray(j?.episodes) ? j.episodes : [];
}

// ---------------------------------------------------------------------------
// Link helpers. Detail links mirror the site's own routes
// (/details/<kind>/<id>); watch links carry title/year/date/imdb as query
// params so stream.ts can run the vidstuck handshake without a second
// details round-trip (it still fetches details when they are missing).
// ---------------------------------------------------------------------------

export function detailsLink(kind: Kind, id: number): string {
  return `${SITE}/details/${kind}/${id}`;
}

export interface WatchMeta {
  title?: string;
  year?: string;
  date?: string;
  imdb?: string;
}

function metaQuery(meta: WatchMeta): string {
  const pairs: Array<[string, string]> = [];
  if (meta.title) pairs.push(["title", meta.title]);
  if (meta.year) pairs.push(["year", meta.year]);
  if (meta.date) pairs.push(["date", meta.date]);
  if (meta.imdb) pairs.push(["imdb", meta.imdb]);
  if (!pairs.length) return "";
  return (
    "?" +
    pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")
  );
}

export function watchMovieLink(id: string | number, meta: WatchMeta = {}): string {
  return `${SITE}/watch/movie/${id}${metaQuery(meta)}`;
}

export function watchEpisodeLink(
  id: string | number,
  season: number,
  episode: number,
  meta: WatchMeta = {},
): string {
  return `${SITE}/watch/tv/${id}/${season || 1}/${episode || 1}${metaQuery(meta)}`;
}

export interface ZxParsed {
  kind: Kind | "";
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
  date: string;
  imdb: string;
}

export function parseZxLink(link: string): ZxParsed {
  const s = String(link || "");
  const out: ZxParsed = {
    kind: "",
    id: "",
    season: 0,
    episode: 0,
    title: "",
    year: "",
    date: "",
    imdb: "",
  };
  const m = s.match(/\/(movie|tv)\/(\d+)(?:\/(\d+)\/(\d+))?/);
  if (m) {
    out.kind = m[1] as Kind;
    out.id = m[2];
    out.season = m[3] ? parseInt(m[3], 10) || 0 : 0;
    out.episode = m[4] ? parseInt(m[4], 10) || 0 : 0;
  }
  const q = s.indexOf("?");
  if (q >= 0) {
    const params = new URLSearchParams(s.slice(q + 1));
    out.title = params.get("title") || "";
    out.year = params.get("year") || "";
    out.date = params.get("date") || "";
    out.imdb = params.get("imdb") || "";
  }
  return out;
}

export function cardToPost(item: any, fallback: Kind): Post | null {
  if (!item || typeof item !== "object") return null;
  const id = Number(item.id);
  const title = titleOf(item).trim();
  if (!id || !title) return null;
  const kind = mediaTypeOf(item, fallback);
  const image = img(item.poster_path, "w500") || img(item.backdrop_path, "w342");
  return {
    title,
    link: detailsLink(kind, id),
    image,
  };
}
