import { ProviderContext, Stream, TextTracks } from "../types";
import {
  SOURCE_LABELS,
  anneUrl,
  bucketForHeight,
  fetchTmdb,
  jenniferUrl,
  languageName,
  parseAniLink,
  proxySourceUrls,
  sourceHeaders,
  streamHeaders,
  streamKind,
} from "./ani";

interface CzSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<CzSettings> {
  const fallback: CzSettings = {
    preferredQuality: "auto",
    allowedResolutions: ["2160", "1080", "720", "480", "360"],
    autoSubtitles: true,
  };
  try {
    const kv: any = (providerContext as any).kvStore;
    if (!kv || typeof kv.get !== "function") return fallback;
    const [preferredQuality, allowedResolutions, autoSubtitles] = await Promise.all([
      kv.get("preferredQuality"),
      kv.get("allowedResolutions"),
      kv.get("autoSubtitles"),
    ]);
    return {
      preferredQuality:
        preferredQuality !== undefined && preferredQuality !== null
          ? String(preferredQuality)
          : fallback.preferredQuality,
      allowedResolutions: Array.isArray(allowedResolutions)
        ? allowedResolutions.map((v: any) => String(v))
        : fallback.allowedResolutions,
      autoSubtitles:
        autoSubtitles === undefined || autoSubtitles === null ? true : !!autoSubtitles,
    };
  } catch (e) {
    return fallback;
  }
}

function heightOf(stream: Stream): number | undefined {
  const h = parseInt(String(stream.quality || ""), 10);
  return isNaN(h) ? undefined : h;
}

function applySettings(streams: Stream[], settings: CzSettings): Stream[] {
  if (!streams.length) return streams;
  let filtered = streams.filter((s) => {
    const bucket = bucketForHeight(heightOf(s));
    return bucket === "auto" || settings.allowedResolutions.indexOf(bucket) !== -1;
  });
  if (!filtered.length) filtered = streams;
  if (settings.preferredQuality && settings.preferredQuality !== "auto") {
    const idx = filtered.findIndex(
      (s) => bucketForHeight(heightOf(s)) === settings.preferredQuality,
    );
    if (idx > 0) {
      const picked = filtered.splice(idx, 1)[0];
      filtered.unshift(picked);
    }
  }
  return filtered;
}

/**
 * Try endpoints in order; return the first JSON body that parses.
 * (proxy/flikhub hosts come and go — proxy3 works where proxy1 is 403
 * and vice versa, so the player spreads its bets across hosts.)
 */
async function fetchJsonFirst(
  providerContext: ProviderContext,
  urls: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<any | null> {
  const { axios } = providerContext;
  const headers = sourceHeaders(providerContext);
  for (const url of urls) {
    try {
      const res = await axios.get(url, { headers, signal, timeout: timeoutMs });
      if (res.data && typeof res.data === "object") return res.data;
    } catch (e) {
      // try the next endpoint
    }
  }
  return null;
}

function jenniferSubtitles(data: any): TextTracks {
  const subs = Array.isArray(data && data.subtitles) ? data.subtitles : [];
  const tracks: TextTracks = [];
  for (const s of subs) {
    if (!s || !s.url) continue;
    const cleanUrl = String(s.url).split(/[?#]/)[0].toLowerCase();
    const isVtt = cleanUrl.slice(-4) === ".vtt";
    tracks.push({
      title: s.title ? `${languageName(s.language)} ${s.title}` : languageName(s.language),
      language: languageName(s.language),
      type: isVtt ? "text/vtt" : "application/x-subrip",
      uri: String(s.url),
    });
  }
  return tracks;
}

function resolutionHeight(resolution: any): number | undefined {
  const m = String(resolution || "").match(/x(\d{3,4})/i) || String(resolution || "").match(/^(\d{3,4})$/);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return isNaN(n) ? undefined : n;
}

/** Jennifer (punkflix): HLS playlist + remux direct file + subtitles. */
async function resolveJennifer(
  providerContext: ProviderContext,
  type: string,
  id: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const data = await fetchJsonFirst(
    providerContext,
    [jenniferUrl(type, id, season, episode)],
    12000,
    signal,
  );
  if (!data || !data.stream) return [];

  const h = resolutionHeight(data.quality && data.quality.resolution);
  // Standard quality buckets only (e.g. 3840x1600 -> "2160").
  const quality = h ? bucketForHeight(h) : undefined;
  const headers = streamHeaders(providerContext);
  const subs = withSubtitles ? jenniferSubtitles(data) : [];
  const out: Stream[] = [];

  const hlsUrl = data.stream.hls || data.stream.original;
  if (hlsUrl) {
    const s: Stream = {
      server: SOURCE_LABELS.jennifer,
      link: String(hlsUrl),
      type: "m3u8",
      quality,
      headers,
    };
    if (subs.length) s.subtitles = subs;
    out.push(s);
  }

  const remux = data.stream.remux;
  if (remux && data.remux_playable !== false) {
    const container = String(data.container || "").toLowerCase();
    const s: Stream = {
      server: SOURCE_LABELS.jennifer,
      link: String(remux),
      type: container === "mkv" ? "mkv" : container === "mov" ? "mp4" : streamKind(String(remux)),
      quality,
      headers,
    };
    if (container) s.tag = container.toUpperCase();
    if (subs.length) s.subtitles = subs;
    out.push(s);
  }
  return out;
}

/** Anne (vidgold): direct .m3u8, only kept when the body really is a playlist. */
async function resolveAnne(
  providerContext: ProviderContext,
  type: string,
  id: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const { axios } = providerContext;
  const url = anneUrl(type, id, season, episode);
  const headers = sourceHeaders(providerContext);
  let text = "";
  try {
    const res = await axios.get(url, { headers, signal, timeout: 20000, responseType: "text" });
    text = typeof res.data === "string" ? res.data : "";
  } catch (e: any) {
    const status = e && e.response ? e.response.status : 0;
    if (status !== 429 && status !== 503) return [];
    try {
      await new Promise((r) => setTimeout(r, 2000));
      const res2 = await axios.get(url, { headers, signal, timeout: 20000, responseType: "text" });
      text = typeof res2.data === "string" ? res2.data : "";
    } catch (e2) {
      return [];
    }
  }
  if (text.trim().indexOf("#EXTM3U") !== 0) return [];
  return [
    {
      server: SOURCE_LABELS.anne,
      link: url,
      type: "m3u8",
      headers: streamHeaders(providerContext),
    },
  ];
}

function inferDashQuality(url: string): string | undefined {
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch (e) {
    // keep raw
  }
  const m = decoded.match(/_(2160|1440|1080|720|576|480|360)(?:_|$)/);
  return m ? m[1] : undefined;
}

/**
 * Generic yenime/flikhub JSON sources (zendaya/scarlet/berlin/sadie).
 * Responses look like { source: { source, label, url, qualities?, defaultQuality? } }.
 * When qualities are present each one becomes its own server entry.
 */
async function resolveProxySource(
  providerContext: ProviderContext,
  sourceId: string,
  type: string,
  id: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const data = await fetchJsonFirst(
    providerContext,
    proxySourceUrls(sourceId, type, id, season, episode),
    12000,
    signal,
  );
  const src = data && data.source ? data.source : null;
  if (!src) return [];

  const server = src.label ? String(src.label) : SOURCE_LABELS[sourceId] || sourceId;
  const headers = streamHeaders(providerContext);
  const out: Stream[] = [];

  const qualities = src.qualities && typeof src.qualities === "object" ? src.qualities : null;
  if (qualities) {
    const keys = Object.keys(qualities).sort((a, b) => {
      const rank = (k: string) => (k === "4k" ? 2160 : parseInt(k, 10) || 0);
      return rank(b) - rank(a);
    });
    for (const k of keys) {
      const q = qualities[k];
      const qurl = q && q.url ? String(q.url) : "";
      if (!qurl) continue;
      out.push({
        server,
        link: qurl,
        type: streamKind(qurl),
        quality: k === "4k" ? "2160" : k,
        headers,
      });
    }
    if (out.length) return out;
  }

  if (src.url) {
    const url = String(src.url);
    const kind = streamKind(url);
    return [
      {
        server,
        link: url,
        type: kind,
        quality: kind === "mpd" ? inferDashQuality(url) : undefined,
        headers,
      },
    ];
  }
  return [];
}

function normalizeTitle(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Anime links carry Shikimori ids, but the stream sources are keyed by
 * TMDB id. Map the title (from the URL slug) to its TMDB entry via a
 * genre-16 TV search and an exact normalized title match.
 */
async function resolveAnimeTmdbId(
  providerContext: ProviderContext,
  slug: string,
  signal?: AbortSignal,
): Promise<{ type: "tv" | "movie"; id: string } | null> {
  const query = slug.replace(/-/g, " ").trim();
  if (!query) return null;
  const want = normalizeTitle(query);

  const tvData = await fetchTmdb(
    providerContext,
    "/search/tv",
    [
      ["query", query],
      ["with_genres", "16"],
      ["page", "1"],
    ],
    signal,
  ).catch(() => ({}));
  const tvResults: any[] = Array.isArray(tvData && tvData.results) ? tvData.results : [];
  for (const r of tvResults) {
    const names = [r.name, r.original_name];
    for (const n of names) {
      if (n && normalizeTitle(String(n)) === want) {
        return { type: "tv", id: String(r.id) };
      }
    }
  }

  const movieData = await fetchTmdb(
    providerContext,
    "/search/movie",
    [
      ["query", query],
      ["with_genres", "16"],
      ["page", "1"],
    ],
    signal,
  ).catch(() => ({}));
  const movieResults: any[] =
    Array.isArray(movieData && movieData.results) ? movieData.results : [];
  for (const r of movieResults) {
    const names = [r.title, r.original_title];
    for (const n of names) {
      if (n && normalizeTitle(String(n)) === want) {
        return { type: "movie", id: String(r.id) };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every primary source above returns nothing. Results are
// playability-filtered so dead links never surface as servers.
// ---------------------------------------------------------------------------

const FB_NF_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FB_CYNEVA_API = "https://api.cyneva.space";
const FB_NFLIX_BASE = "https://nflixtv.cc";
const FB_NFLIX_SUBS = "https://sub.vdrk.site";

async function fbGetJson(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<any | null> {
  try {
    const res = await providerContext.axios.get(url, {
      headers,
      signal,
      timeout: 15000,
      responseType: "text",
      validateStatus: () => true,
    });
    if (!res || res.status < 200 || res.status >= 300) return null;
    const data = res.data;
    return typeof data === "string" ? JSON.parse(data) : data || null;
  } catch (e) {
    return null;
  }
}

function fbAbsUrl(base: string, u: string): string {
  const s = String(u || "");
  return s.indexOf("/") === 0 ? `${base}${s}` : s;
}

function fbQualityHeight(label?: string | number): number | undefined {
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

function fbHeightFromUrl(url: string): number | undefined {
  const s = String(url || "");
  const m =
    s.match(/[^a-z0-9](\d{3,4})p(?:[^a-z0-9]|$)/i) || s.match(/x(\d{3,4})(?:[^0-9]|$)/i);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return isNaN(n) ? undefined : n;
}

function fbTypeFromHint(url: string, hint: any): string {
  const k = String(hint || "").toLowerCase();
  if (k.indexOf("mpd") !== -1 || k.indexOf("dash") !== -1) return "mpd";
  if (k.indexOf("mkv") !== -1 || k.indexOf("matroska") !== -1) return "mkv";
  if (k.indexOf("webm") !== -1) return "webm";
  if (k.indexOf("mp4") !== -1 || k.indexOf("mov") !== -1) return "mp4";
  if (k.indexOf("hls") !== -1 || k.indexOf("m3u8") !== -1) return "m3u8";
  return streamKind(url);
}

async function fbProbeOk(providerContext: ProviderContext, s: Stream): Promise<boolean> {
  try {
    if (String(s.link).indexOf("data:") === 0) {
      const B: any = (globalThis as any).Buffer;
      if (!B) return true;
      const dec = B.from(String(s.link).split(",")[1] || "", "base64").toString("utf8", 0, 60);
      if (dec.indexOf("#EXTM3U") === 0) s.type = "m3u8";
      return dec.indexOf("#EXTM3U") === 0;
    }
    const res = await providerContext.axios.get(s.link, {
      headers: { ...(s.headers || {}), Range: "bytes=0-1023" },
      responseType: "text",
      timeout: 6000,
      validateStatus: () => true,
      maxRedirects: 5,
    });
    const status = res.status;
    if (!(status >= 200 && status < 400)) return false;

    // Sniff the actual container from the first bytes and correct the
    // declared type when the URL-based guess was wrong (signed HLS
    // URLs without ".m3u8", extensionless MKVs, ...). A mislabeled
    // type makes the app player fail with "unable to read video
    // container" even though the URL itself is fine. (Text response
    // on purpose: the ASCII signatures below survive UTF-8 decoding,
    // and text is the only response shape guaranteed identical in
    // every provider runtime.)
    const body = typeof res.data === "string" ? res.data : "";
    const ct = String((res.headers && res.headers["content-type"]) || "").toLowerCase();
    const trimmed = body.replace(/^\s+/, "");
    if (/^<!doctype|^\s*<html/i.test(body)) return false; // HTML error page
    if (trimmed.indexOf("#EXTM3U") === 0) { s.type = "m3u8"; return true; }
    if (body.indexOf("<MPD") !== -1) { s.type = "mpd"; return true; }
    if (body.slice(4, 8) === "ftyp") { s.type = "mp4"; return true; }
    if (body.charCodeAt(0) === 0x1a && body.charCodeAt(1) === 0x45) {
      s.type = ct.indexOf("webm") !== -1 ? "webm" : "mkv";
      return true;
    }
    if (ct.indexOf("mpegurl") !== -1) { s.type = "m3u8"; return true; }
    if (ct.indexOf("dash+xml") !== -1) { s.type = "mpd"; return true; }
    if (ct.indexOf("x-matroska") !== -1) { s.type = "mkv"; return true; }
    if (ct.indexOf("video/mp4") !== -1) { s.type = "mp4"; return true; }
    if (s.type === "m3u8") return false; // declared HLS but bytes are not a playlist
    return true;
  } catch (e) {
    return true; // network/timeout: unknown, keep the stream
  }
}

async function fbFilterPlayable(
  providerContext: ProviderContext,
  streams: Stream[],
): Promise<Stream[]> {
  if (!streams.length) return streams;
  const probeCount = Math.min(streams.length, 6);
  const verdicts: Array<boolean | undefined> = new Array(probeCount).fill(undefined);
  let done = 0;
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        resolve();
      }
    };
    streams.slice(0, probeCount).forEach((s, i) => {
      fbProbeOk(providerContext, s).then(
        (ok) => {
          verdicts[i] = ok;
          done++;
          if (done >= probeCount) return finish();
          // Early exit: once the first surviving stream is verified
          // and at least one further verdict is in, stop waiting on
          // slow probes (undecided streams stay, unprobed).
          let firstOk = -1;
          for (let j = 0; j < probeCount; j++) {
            if (verdicts[j] === undefined) break;
            if (verdicts[j]) {
              firstOk = j;
              break;
            }
          }
          if (firstOk >= 0 && done >= Math.min(probeCount, firstOk + 2)) finish();
        },
        () => {
          verdicts[i] = true;
          done++;
          if (done >= probeCount) finish();
        },
      );
    });
  });
  return streams.filter((_, i) => i >= probeCount || verdicts[i] !== false);
}

async function resolveCynevaFallback(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const path =
    kind === "tv"
      ? `/api/v1/streams/tv/${id}?season=${season || 1}&episode=${episode || 1}`
      : `/api/v1/streams/movie/${id}`;
  const j = await fbGetJson(
    providerContext,
    `${FB_CYNEVA_API}${path}`,
    { "User-Agent": FB_NF_UA, Referer: "https://cyneva.space/", Accept: "application/json" },
    signal,
  );
  const sources = Array.isArray(j && j.sources) ? j.sources : [];
  if (!sources.length) return [];
  const subs: TextTracks = [];
  if (withSubtitles !== false && Array.isArray(j && j.subtitles)) {
    const seen = new Set<string>();
    for (const s of j.subtitles) {
      if (!s || !s.url) continue;
      const url = fbAbsUrl(FB_CYNEVA_API, String(s.url));
      if (seen.has(url)) continue;
      seen.add(url);
      const name = languageName(s.label || s.lang || s.language || "");
      const clean = url.split(/[?#]/)[0].toLowerCase();
      subs.push({
        title: name,
        language: name,
        type: clean.slice(-4) === ".srt" ? "application/x-subrip" : "text/vtt",
        uri: url,
      });
    }
  }
  const headers = {
    "User-Agent": FB_NF_UA,
    Origin: "https://cyneva.space",
    Referer: "https://cyneva.space/",
  };
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    const raw = String(src.url || src.playlist || src.file || "");
    if (!raw) continue;
    const url = fbAbsUrl(FB_CYNEVA_API, raw);
    if (seen.has(url)) continue;
    seen.add(url);
    const h =
      (typeof src.resolution === "number" ? src.resolution : undefined) ||
      fbQualityHeight(src.quality) ||
      fbHeightFromUrl(url);
    const stream: Stream = {
      server: String(src.serverName || src.providerLabel || src.providerId || "Cyneva"),
      link: url,
      type: fbTypeFromHint(url, src.kind),
      quality: bucketForHeight(h),
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    out.push(stream);
  }
  return out;
}

async function resolveNfFallback(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number | undefined,
  episode: number | undefined,
  title: string,
  year: string,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const baseH = {
    "User-Agent": FB_NF_UA,
    Accept: "application/json",
    Referer: `${FB_NFLIX_BASE}/rift-player/player-shell.html`,
  };
  const lease = await fbGetJson(
    providerContext,
    `${FB_NFLIX_BASE}/api/play-lease?id=${encodeURIComponent(id)}`,
    baseH,
    signal,
  );
  const token = String((lease && lease.token) || "");
  if (!token) return [];
  const headers = { ...baseH, "X-Nflix-Play": "1", "X-Nflix-Lease": token };
  const laneLabel: Record<string, string> = {
    elite: "Elite",
    vseeboxv6: "VseeBoxV6",
    "tiktok-cdn": "TikTok CDN",
    antova: "Animie",
  };
  // Subtitles depend only on kind/id/season/episode — fetch them
  // while the lanes resolve instead of after.
  const subsPromise: Promise<TextTracks> = (async () => {
    if (withSubtitles === false) return [];
    try {
      const sp =
        kind === "tv"
          ? `/v1/tv/${id}/${season || 1}/${episode || 1}`
          : `/v1/movie/${id}`;
      const sj = await fbGetJson(
        providerContext,
        `${FB_NFLIX_SUBS}${sp}`,
        { "User-Agent": FB_NF_UA, Referer: `${FB_NFLIX_BASE}/`, Accept: "application/json" },
        signal,
      );
      const acc: TextTracks = [];
      if (Array.isArray(sj)) {
        const seen = new Set<string>();
        for (const s of sj) {
          const f = String((s && s.file) || "");
          const label = String((s && s.label) || "").trim();
          if (!f || !label || seen.has(f)) continue;
          seen.add(f);
          acc.push({ title: label, language: label, type: "text/vtt", uri: f });
        }
      }
      return acc;
    } catch {
      return [];
    }
  })();
  const results = await Promise.allSettled(
    Object.keys(laneLabel).map(async (lane) => {
      const params: Array<[string, string]> = [
        ["id", id],
        ["type", kind],
      ];
      if (kind === "tv") {
        params.push(["season", String(season || 1)], ["episode", String(episode || 1)]);
      }
      if (title) params.push(["title", title]);
      if (year) params.push(["year", year]);
      const qs = params
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join("&");
      const j = await fbGetJson(
        providerContext,
        `${FB_NFLIX_BASE}/api/${lane}-direct/api/v1/play?${qs}`,
        headers,
        signal,
      );
      const list =
        j && Array.isArray(j.sources)
          ? j.sources
          : j && Array.isArray(j.menuSources)
            ? j.menuSources
            : [];
      return list
        .filter((s: any) => s && typeof s === "object" && s.ok !== false)
        .map((s: any) => ({ lane, s }));
    }),
  );
  const raw: Array<{ lane: string; s: any }> = [];
  for (const r of results) {
    if (r.status === "fulfilled" && r.value) raw.push(...r.value);
  }
  if (!raw.length) return [];
  const subs = await subsPromise;
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const { lane, s } of raw) {
    const url = String(s.url || s.directUrl || s.hlsUrl || s.playlistPath || "");
    if (!url || seen.has(url) || url.indexOf("data:") === 0) continue;
    seen.add(url);
    const h =
      (typeof s.quality_height === "number" ? s.quality_height : undefined) ||
      fbQualityHeight(s.quality) ||
      fbQualityHeight(s.progressiveQuality) ||
      fbHeightFromUrl(url);
    const hdrs: Record<string, string> = { "User-Agent": FB_NF_UA };
    if (s.referer) hdrs.Referer = String(s.referer);
    if (s.origin) hdrs.Origin = String(s.origin);
    const stream: Stream = {
      server:
        String(s.label || s.server || laneLabel[lane] || "NFlixTV")
          .replace(/\s*\([^)]*\)\s*$/, "")
          .trim() ||
        laneLabel[lane] ||
        "NFlixTV",
      link: url,
      type: fbTypeFromHint(url, s.kind || s.type),
      quality: bucketForHeight(h),
      headers: hdrs,
    };
    if (subs.length) stream.subtitles = subs;
    out.push(stream);
  }
  return out;
}

async function resolveCrossFallbacks(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number | undefined,
  episode: number | undefined,
  title: string,
  year: string,
  signal: AbortSignal | undefined,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const settled = await Promise.allSettled([
    resolveCynevaFallback(providerContext, kind, id, season, episode, signal, withSubtitles),
    resolveNfFallback(providerContext, kind, id, season, episode, title, year, signal, withSubtitles),
  ]);
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const r of settled) {
    if (r.status !== "fulfilled" || !r.value) continue;
    for (const s of r.value) {
      if (!s.link || seen.has(s.link)) continue;
      seen.add(s.link);
      out.push(s);
    }
  }
  return fbFilterPlayable(providerContext, out);
}

/**
 * Last resort for anime links whose Shikimori->TMDB title mapping failed:
 * find the title on Cyneva's search API by slug and stream from there.
 */
async function resolveCynevaByTitle(
  providerContext: ProviderContext,
  slug: string,
  episode: number | undefined,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const query = slug.replace(/-/g, " ").trim();
  if (!query) return [];
  const want = normalizeTitle(query);
  const j = await fbGetJson(
    providerContext,
    `${FB_CYNEVA_API}/api/v1/search?q=${encodeURIComponent(query)}&type=multi&page=1`,
    { "User-Agent": FB_NF_UA, Referer: "https://cyneva.space/", Accept: "application/json" },
    signal,
  );
  const results: any[] = Array.isArray(j && j.results) ? j.results : [];
  for (const r of results) {
    const kind = String(r.mediaType || r.kind || "").toLowerCase();
    if (kind !== "movie" && kind !== "tv") continue;
    const names = [r.title, r.name, r.originalTitle, r.originalName];
    let hit = false;
    for (const n of names) {
      if (n && normalizeTitle(String(n)) === want) {
        hit = true;
        break;
      }
    }
    if (!hit) continue;
    const streams = await resolveCynevaFallback(
      providerContext,
      kind,
      String(r.id),
      1,
      episode || 1,
      signal,
      withSubtitles,
    );
    return fbFilterPlayable(providerContext, streams);
  }
  return [];
}


// ---------------------------------------------------------------------------
// Subtitle hardening: fleet lanes attach every subtitle track the source
// offers — often 60+ tracks with the same language listed twice (code and
// name forms) and some dead (proxy 5xx / error JSON served as .vtt).
// Dead or mislabeled tracks can break playback in-app, so before streams
// are returned we dedupe tracks by language (English first, capped),
// probe each survivor, drop dead ones, and correct the declared MIME
// type from the actual payload sniff. Fail-open: any unexpected error
// leaves the original tracks untouched.
// ---------------------------------------------------------------------------

const FB_SUB_LANG_CODES: Record<string, string> = {
  en: "english", eng: "english", ar: "arabic", ara: "arabic", bg: "bulgarian",
  bs: "bosnian", cs: "czech", da: "danish", de: "german", el: "greek",
  es: "spanish", spa: "spanish", fa: "persian", fi: "finnish", fr: "french",
  fra: "french", he: "hebrew", hi: "hindi", hin: "hindi", hr: "croatian",
  hu: "hungarian", id: "indonesian", it: "italian", ja: "japanese",
  ko: "korean", lt: "lithuanian", lv: "latvian", nl: "dutch", no: "norwegian",
  nb: "norwegian", nn: "norwegian", pl: "polish", pt: "portuguese",
  ro: "romanian", ru: "russian", sk: "slovak", sl: "slovenian",
  sv: "swedish", th: "thai", tr: "turkish", uk: "ukrainian", vi: "vietnamese",
  zh: "chinese", et: "estonian", mk: "macedonian", ms: "malay",
  ta: "tamil", tam: "tamil", te: "telugu", tel: "telugu", bn: "bengali",
  ben: "bengali", mr: "marathi", mar: "marathi", ml: "malayalam",
  mal: "malayalam", kn: "kannada", kan: "kannada", pa: "punjabi",
  pan: "punjabi", ur: "urdu", urd: "urdu",
};

function fbSubLangKey(name: string): string {
  const raw = String(name || "").trim().toLowerCase();
  if (FB_SUB_LANG_CODES[raw]) return FB_SUB_LANG_CODES[raw];
  return raw.replace(/\s*\(.*\)$/, "").trim();
}

function fbSniffSubType(body: string): string {
  const b = String(body || "").replace(/^\uFEFF/, "").trimStart();
  if (!b) return "bad";
  if (b.indexOf("WEBVTT") === 0) return "text/vtt";
  if (/^\d+\s*\r?\n\d{2}:\d{2}:\d{2}/.test(b.slice(0, 40))) return "application/x-subrip";
  if (b.indexOf("<?xml") === 0 || b.indexOf("<tt") === 0) return "application/ttml+xml";
  if (/^<!doctype|^<html/i.test(b.slice(0, 30)) || b.charAt(0) === "{" || b.charAt(0) === "[") return "bad";
  return "unknown";
}

async function fbCleanSubList(
  providerContext: ProviderContext,
  subs: TextTracks,
  signal?: AbortSignal,
  headers?: any,
): Promise<TextTracks> {
  const byKey = new Map<string, TextTracks[number]>();
  for (const t of subs) {
    const key = fbSubLangKey(t.title || t.language);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, t);
  }
  let list = Array.from(byKey.values());
  list.sort((a, b) => {
    const ea = fbSubLangKey(a.title || a.language) === "english" ? 0 : 1;
    const eb = fbSubLangKey(b.title || b.language) === "english" ? 0 : 1;
    return ea - eb;
  });
  list = list.slice(0, 15);

  const checked = await Promise.all(
    list.map(async (t) => {
      try {
        const res: any = await providerContext.axios.get(t.uri, {
          headers: { ...(headers || {}), Range: "bytes=0-2047" },
          responseType: "text",
          validateStatus: () => true,
          timeout: 6000,
          maxRedirects: 5,
          signal,
        });
        const body = typeof res.data === "string" ? res.data : "";
        const status = Number(res.status);
        const sniff = fbSniffSubType(body);
        if (status >= 400 || sniff === "bad" || !body.trim()) return { track: null, threw: false };
        const track: TextTracks[number] =
          sniff !== "unknown" && sniff !== t.type
            ? { ...t, type: sniff as TextTracks[number]["type"] }
            : t;
        return { track, threw: false };
      } catch (e) {
        return { track: t, threw: true };
      }
    }),
  );
  const good = checked
    .filter((c) => c.track)
    .map((c) => c.track as TextTracks[number]);
  const threwCount = checked.filter((c) => c.threw).length;
  if (good.length) return good;
  // Every probe failed: if they all threw (network/probe infra), fail
  // open with the deduped list; if servers answered with errors, the
  // tracks are genuinely dead — drop them all.
  return threwCount === list.length ? list : [];
}

async function fbValidateSubtitles(
  providerContext: ProviderContext,
  streams: Stream[],
  signal?: AbortSignal,
): Promise<Stream[]> {
  try {
    if (!streams.length) return streams;
    const groups = new Map<string, Stream[]>();
    for (const s of streams) {
      const subs = s.subtitles;
      if (!subs || !subs.length) continue;
      const key = `${subs[0].uri}|${subs[subs.length - 1].uri}|${subs.length}`;
      const g = groups.get(key);
      if (g) g.push(s);
      else groups.set(key, [s]);
    }
    await Promise.all(
      Array.from(groups.values()).map(async (group) => {
        const cleaned = await fbCleanSubList(
          providerContext,
          group[0].subtitles as TextTracks,
          signal,
          group[0].headers,
        );
        for (const s of group) {
          if (cleaned.length) s.subtitles = cleaned;
          else delete s.subtitles;
        }
      }),
    );
  } catch (e) {
    // fail-open: return streams untouched
  }
  return streams;
}

export const getStream = async function ({
  link,
  type,
  signal,
  providerContext,
  isDownload,
}: {
  link: string;
  type: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  const settings = await readSettings(providerContext);
  const parsed = parseAniLink(link);
  if (!parsed.id) return [];

  let mediaType: string;
  let mediaId = parsed.id;
  let season: number | undefined;
  let episode: number | undefined;

  if (parsed.kind === "anime") {
    const mapped = await resolveAnimeTmdbId(providerContext, parsed.slug, signal);
    if (!mapped) {
      const fb = await resolveCynevaByTitle(
        providerContext,
        parsed.slug,
        parsed.episode,
        signal,
        settings.autoSubtitles,
      );
      return fbValidateSubtitles(providerContext, applySettings(fb, settings), signal);
    }
    mediaType = mapped.type;
    mediaId = mapped.id;
    if (mediaType === "tv") {
      // AniCine anime numbering is absolute (Shikimori); TMDB series are
      // usually a single season with the same numbering for TV anime.
      season = 1;
      episode = parsed.episode || 1;
    }
  } else if (parsed.kind === "tv") {
    mediaType = "tv";
    season = parsed.season || 1;
    episode = parsed.episode || 1;
  } else {
    mediaType = parsed.kind === "movie" ? "movie" : type === "series" ? "tv" : "movie";
    if (mediaType === "tv") {
      season = parsed.season || 1;
      episode = parsed.episode || 1;
    }
  }

  // Soft deadline for the primary-lane phase: Anne walks two
  // sequential 20s-timeout fetches, so a hung lane must not hold the
  // whole call hostage. Proceed with whatever settled within 12s;
  // the cross-fallbacks below rescue a fully-dead primary phase.
  const laneFns: Array<() => Promise<Stream[]>> = [
    () => resolveJennifer(providerContext, mediaType, mediaId, season, episode, signal, settings.autoSubtitles),
    () => resolveProxySource(providerContext, "zendaya", mediaType, mediaId, season, episode, signal),
    () => resolveAnne(providerContext, mediaType, mediaId, season, episode, signal),
    () => resolveProxySource(providerContext, "scarlet", mediaType, mediaId, season, episode, signal),
    () => resolveProxySource(providerContext, "berlin", mediaType, mediaId, season, episode, signal),
    () => resolveProxySource(providerContext, "sadie", mediaType, mediaId, season, episode, signal),
  ];
  const settled: Array<PromiseFulfilledResult<Stream[]> | PromiseRejectedResult | undefined> =
    laneFns.map(() => undefined);
  const tracked = laneFns.map((fn, i) =>
    fn()
      .then((v) => {
        settled[i] = { status: "fulfilled", value: v };
      })
      .catch((reason) => {
        settled[i] = { status: "rejected", reason };
      }),
  );
  await Promise.race([Promise.all(tracked), new Promise((r) => setTimeout(r, 12000))]);

  // Flatten in priority order, dedupe identical URLs (berlin/sadie often
  // fall back to the zendaya URL server-side).
  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const r of settled) {
    if (!r || r.status !== "fulfilled" || !r.value) continue;
    for (const s of r.value) {
      if (!s.link || seen.has(s.link)) continue;
      seen.add(s.link);
      streams.push(s);
    }
  }
  if (streams.length) {
    // Probe-filter primaries too (dead first streams were reachable
    // here before — e.g. Scarlet 410 ahead of playable lanes).
    const playable = await fbFilterPlayable(providerContext, streams);
    streams.length = 0;
    streams.push(...playable);
  }
  if (!streams.length) {
    const fb = await resolveCrossFallbacks(
      providerContext,
      mediaType,
      mediaId,
      season,
      episode,
      parsed.slug ? parsed.slug.replace(/-/g, " ") : "",
      "",
      signal,
      settings.autoSubtitles,
    );
    streams.push(...fb);
  }
  if (!streams.length) return [];

  let ordered = streams;
  if (isDownload) {
    // Quick Download uses server #1: put direct files first (best quality
    // first), adaptive formats (m3u8/mpd) last. All servers still returned.
    const direct = streams.filter((s) => s.type !== "m3u8" && s.type !== "mpd");
    const adaptive = streams.filter((s) => s.type === "m3u8" || s.type === "mpd");
    direct.sort((a, b) => (heightOf(b) || 0) - (heightOf(a) || 0));
    ordered = direct.concat(adaptive);
  }

  return fbValidateSubtitles(providerContext, applySettings(ordered, settings), signal);
};
