// Shared NFlixTV helpers for the Vega provider.
//
// Site: https://nflixtv.cc (vanilla-JS SPA, hash routing, TMDB-backed catalog)
// Keyless APIs (verified):
//   Catalog/detail — server-side TMDB proxy, no key, no login:
//     GET /api/tmdb/trending/<all|movie|tv>/<day|week>?language=en-US&page=N
//     GET /api/tmdb/discover/<movie|tv>?with_genres=&sort_by=&include_adult=false&page=N
//     GET /api/tmdb/search/multi?query=&include_adult=false&page=N
//     GET /api/tmdb/<movie|tv>/<tmdbId>?append_to_response=external_ids,credits,...
//     GET /api/tmdb/tv/<tmdbId>/season/<n>?language=en-US
//   Playback — the "Rift" player shell mints a per-title lease token, then
//   calls per-lane play endpoints with it:
//     GET /api/play-lease?id=<tmdbId>            -> {ok, token:"<exp>.<tid>.<hash>", exp, tid}
//     GET /api/<lane>-direct/api/v1/play?id=&type=movie|tv[&season=&episode=]
//         [&title=&year=]                        -> {ok, sources:[{url,kind,type,quality,...}]}
//         headers: X-Nflix-Play: 1, X-Nflix-Lease: <token>
//   Lanes that return direct playable URLs for guests (verified):
//     elite       -> direct MP4 files (shegu.net signed URLs)
//     vseeboxv6   -> direct HLS playlists (herewego24.com, per-quality variants)
//     tiktok-cdn  -> direct MKV files (R2 URLs)
//     antova      -> animation-only HLS playlists (herewego24.com anime_dub)
//   (nflix/gcdn and mint/hakunaymatata CDNs reject direct fetches with
//    403/429 under every header shape tried; ultra returns data:-URI
//    playlists app players cannot be relied on to load — all skipped.)
//   Subtitles — keyless VTT lists:
//     GET https://sub.vdrk.site/v1/movie/<tmdbId>
//     GET https://sub.vdrk.site/v1/tv/<tmdbId>/<season>/<episode>
//         -> [{label, file}]
import { Post, ProviderContext, TextTracks } from "../types";

export const BASE = "https://nflixtv.cc";
export const SUBS_BASE = "https://sub.vdrk.site";
export const IMG = "https://image.tmdb.org/t/p/w500";
export const IMG_BIG = "https://image.tmdb.org/t/p/w780";
export const IMG_STILL = "https://image.tmdb.org/t/p/w300";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=NFlixTV";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/`,
    Accept: "application/json",
  };
}

export type PlayHeaderVariant = "std" | "bare" | "common";

/**
 * Header shapes for lease/lane calls. The desktop-browser shape ("std")
 * works from plain axios, but some app HTTP stacks drop or reject exotic
 * headers (Sec-Fetch-*, Referer) — stream.ts retries with the other shapes
 * if a round comes back empty. Deliberately no Sec-Fetch-* headers here:
 * they are unnecessary (lanes accept plain UA+Referer requests) and are
 * forbidden-header names in several fetch/XHR implementations.
 */
export function playHeaders(
  providerContext: ProviderContext,
  variant: PlayHeaderVariant = "std",
): Record<string, string> {
  if (variant === "bare") {
    return { "User-Agent": BROWSER_UA, Accept: "application/json" };
  }
  if (variant === "common") {
    // App-provided fingerprint untouched apart from the shell Referer.
    return {
      ...(providerContext.commonHeaders || {}),
      Referer: `${BASE}/rift-player/player-shell.html`,
      Accept: "application/json",
    };
  }
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/rift-player/player-shell.html`,
    Accept: "application/json",
  };
}

export function streamHeaders(): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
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

async function fetchJsonUrl(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(url, {
    headers,
    signal,
    timeout,
    responseType: "text",
  });
  const data = res.data;
  return typeof data === "string" ? JSON.parse(data) : data || {};
}

// ---------------------------------------------------------------------------
// TMDB proxy fetchers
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
    buildUrl(`${BASE}/api/tmdb${path}`, all),
    siteHeaders(providerContext),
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

export async function fetchTrending(
  providerContext: ProviderContext,
  type: string,
  page: number,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const t = type === "movie" || type === "tv" ? type : "all";
  const j = await fetchTmdb(
    providerContext,
    `/trending/${t}/week`,
    [["page", String(page || 1)]],
    signal,
  );
  return Array.isArray(j && j.results) ? j.results : [];
}

export interface DiscoverOpts {
  genreId?: string;
  sortBy?: string;
  voteCountGte?: string;
}

export async function fetchDiscover(
  providerContext: ProviderContext,
  type: string,
  page: number,
  opts: DiscoverOpts,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const params: Array<[string, string]> = [
    ["include_adult", "false"],
    ["sort_by", opts.sortBy || "popularity.desc"],
    ["page", String(page || 1)],
  ];
  if (opts.genreId) params.push(["with_genres", String(opts.genreId)]);
  if (opts.voteCountGte) params.push(["vote_count.gte", String(opts.voteCountGte)]);
  const j = await fetchTmdb(providerContext, `/discover/${type}`, params, signal);
  return Array.isArray(j && j.results) ? j.results : [];
}

export async function fetchSearch(
  providerContext: ProviderContext,
  q: string,
  page: number,
  signal?: AbortSignal,
): Promise<TmdbCard[]> {
  const j = await fetchTmdb(
    providerContext,
    "/search/multi",
    [
      ["query", q],
      ["include_adult", "false"],
      ["page", String(page || 1)],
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
  return fetchTmdb(
    providerContext,
    `/${kind}/${id}`,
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
  return fetchTmdb(providerContext, `/tv/${id}/season/${season}`, [], signal);
}

// ---------------------------------------------------------------------------
// Playback lease + lanes
// ---------------------------------------------------------------------------

interface LeaseEntry {
  token: string;
  expMs: number;
}

const leaseCache = new Map<string, LeaseEntry>();
const leaseInflight = new Map<string, Promise<string>>();

export async function getLease(
  providerContext: ProviderContext,
  tid: string,
  signal?: AbortSignal,
  forceRenew?: boolean,
  variant: PlayHeaderVariant = "std",
): Promise<string> {
  // Keyed by header variant too: if the fleet binds a lease to the shape
  // of the minting request, each retry round needs its own token.
  const cacheKey = `${variant}:${tid}`;
  const entryCached = leaseCache.get(cacheKey);
  if (!forceRenew && entryCached && entryCached.expMs - Date.now() > 60000) {
    return entryCached.token;
  }
  // Coalesce concurrent mints: all four lanes start together on a cold
  // cache, and minting four leases at once invites throttling. Join an
  // in-flight fetch; a force-renew caller accepts its result only if
  // the cache actually changed underneath it.
  const inflight = leaseInflight.get(cacheKey);
  if (inflight) {
    try {
      await inflight;
    } catch {}
    const now = leaseCache.get(cacheKey);
    if (now && now !== entryCached) return now.token;
    if (!forceRenew && now && now.expMs - Date.now() > 60000) return now.token;
  }
  const p = (async (): Promise<string> => {
    const j = await fetchJsonUrl(
      providerContext,
      buildUrl(`${BASE}/api/play-lease`, [["id", tid]]),
      playHeaders(providerContext, variant),
      signal,
    );
    const token = String((j && j.token) || "");
    if (!token) throw new Error("NFlixTV: empty play lease");
    let expMs = (Number(j && j.exp) || 0) * 1000;
    if (!expMs) {
      const first = parseInt(token.split(".")[0], 10);
      expMs = isNaN(first) ? Date.now() + 5 * 60 * 1000 : first * 1000;
    }
    leaseCache.set(cacheKey, { token, expMs });
    return token;
  })();
  leaseInflight.set(cacheKey, p);
  try {
    return await p;
  } finally {
    if (leaseInflight.get(cacheKey) === p) leaseInflight.delete(cacheKey);
  }
}

export interface NfParsedLink {
  kind: "movie" | "tv" | "";
  id: string;
  season: number;
  episode: number;
  title: string;
  year: string;
}

export async function fetchLane(
  providerContext: ProviderContext,
  lane: string,
  parsed: NfParsedLink,
  signal?: AbortSignal,
  variant: PlayHeaderVariant = "std",
): Promise<any[]> {
  const params: Array<[string, string]> = [
    ["id", parsed.id],
    ["type", parsed.kind],
  ];
  if (parsed.kind === "tv") {
    params.push(
      ["season", String(parsed.season > 0 ? parsed.season : 1)],
      ["episode", String(parsed.episode > 0 ? parsed.episode : 1)],
    );
  }
  if (parsed.title) params.push(["title", parsed.title]);
  if (parsed.year) params.push(["year", parsed.year]);
  const url = buildUrl(`${BASE}/api/${lane}-direct/api/v1/play`, params);

  const attempt = async (forceRenew: boolean): Promise<any> => {
    const token = await getLease(providerContext, parsed.id, signal, forceRenew, variant);
    const headers = {
      ...playHeaders(providerContext, variant),
      "X-Nflix-Play": "1",
      "X-Nflix-Lease": token,
    };
    return fetchJsonUrl(providerContext, url, headers, signal);
  };

  let j: any;
  try {
    j = await attempt(false);
  } catch (e) {
    j = await attempt(true);
  }
  // The site retries once with a fresh lease when the lane answers
  // 403 {"error":"play unavailable"}; mirror that.
  if (
    j &&
    !Array.isArray(j.sources) &&
    !Array.isArray(j.menuSources) &&
    String(j.error || "").indexOf("play unavailable") !== -1
  ) {
    try {
      j = await attempt(true);
    } catch (e) {
      // keep first response
    }
  }
  const list = Array.isArray(j && j.sources)
    ? j.sources
    : Array.isArray(j && j.menuSources)
      ? j.menuSources
      : [];
  return list.filter((s: any) => s && typeof s === "object" && s.ok !== false);
}

/** Lanes verified to return direct, guest-playable URLs. */
export const PLAY_LANES: Array<{ lane: string; label: string }> = [
  { lane: "elite", label: "Elite" },
  { lane: "vseeboxv6", label: "VseeBoxV6" },
  { lane: "tiktok-cdn", label: "TikTok CDN" },
  { lane: "antova", label: "Animie" },
];

/** Header-shape retry order for lease/lane rounds (see playHeaders). */
export const PLAY_HEADER_VARIANTS: PlayHeaderVariant[] = ["std", "bare", "common"];

// ---------------------------------------------------------------------------
// Subtitles (sub.vdrk.site)
// ---------------------------------------------------------------------------

export async function fetchSubtitles(
  providerContext: ProviderContext,
  parsed: NfParsedLink,
  signal?: AbortSignal,
): Promise<TextTracks> {
  try {
    const path =
      parsed.kind === "tv"
        ? `/v1/tv/${parsed.id}/${parsed.season > 0 ? parsed.season : 1}/${
            parsed.episode > 0 ? parsed.episode : 1
          }`
        : `/v1/movie/${parsed.id}`;
    const j = await fetchJsonUrl(
      providerContext,
      `${SUBS_BASE}${path}`,
      {
        "User-Agent": BROWSER_UA,
        Referer: `${BASE}/`,
        Accept: "application/json",
      },
      signal,
    );
    if (!Array.isArray(j)) return [];
    const out: TextTracks = [];
    const seen = new Set<string>();
    for (const s of j) {
      const file = String((s && s.file) || "");
      const label = String((s && s.label) || "").trim();
      if (!file || !label || seen.has(file)) continue;
      seen.add(file);
      out.push({ title: label, language: label, type: "text/vtt", uri: file });
    }
    return out;
  } catch (e) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

function titleYearQuery(title?: string, year?: string): string {
  const parts: string[] = [];
  if (title) parts.push(`title=${encodeURIComponent(title)}`);
  if (year) parts.push(`year=${encodeURIComponent(year)}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function movieLink(id: string | number): string {
  return `${BASE}/movie/${id}`;
}

export function tvLink(id: string | number): string {
  return `${BASE}/tv/${id}`;
}

export function watchMovieLink(id: string | number, title?: string, year?: string): string {
  return `${BASE}/watch/movie/${id}${titleYearQuery(title, year)}`;
}

export function watchEpisodeLink(
  id: string | number,
  season: number,
  episode: number,
  title?: string,
  year?: string,
): string {
  return `${BASE}/watch/tv/${id}/${season}/${episode}${titleYearQuery(title, year)}`;
}

/**
 * Parses the links nf.ts emits:
 *   /movie/<id>  /tv/<id>  /watch/movie/<id>  /watch/tv/<id>/<s>/<e>
 *   optional ?title=...&year=... query (consumed by the play lanes)
 */
export function parseNfLink(link: string): NfParsedLink {
  const out: NfParsedLink = { kind: "", id: "", season: 0, episode: 0, title: "", year: "" };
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
  const tq = s.match(/[?&]title=([^&]+)/);
  if (tq) {
    try {
      out.title = decodeURIComponent(tq[1]);
    } catch (e) {
      out.title = tq[1];
    }
  }
  const yq = s.match(/[?&]year=(\d{4})/);
  if (yq) out.year = yq[1];
  return out;
}

export function cardToPost(item: TmdbCard, fallbackType?: string): Post | null {
  if (!item || item.id === undefined || item.id === null) return null;
  const kind = String(item.media_type || fallbackType || "").toLowerCase();
  if (kind !== "movie" && kind !== "tv") return null;
  const title = String(item.title || item.name || "").trim();
  if (!title) return null;
  return {
    title,
    link: kind === "movie" ? movieLink(item.id) : tvLink(item.id),
    image: item.poster_path ? `${IMG}${item.poster_path}` : NO_IMAGE,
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
