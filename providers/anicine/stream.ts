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
    if (!mapped) return [];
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

  const settled = await Promise.allSettled([
    resolveJennifer(providerContext, mediaType, mediaId, season, episode, signal, settings.autoSubtitles),
    resolveProxySource(providerContext, "zendaya", mediaType, mediaId, season, episode, signal),
    resolveAnne(providerContext, mediaType, mediaId, season, episode, signal),
    resolveProxySource(providerContext, "scarlet", mediaType, mediaId, season, episode, signal),
    resolveProxySource(providerContext, "berlin", mediaType, mediaId, season, episode, signal),
    resolveProxySource(providerContext, "sadie", mediaType, mediaId, season, episode, signal),
  ]);

  // Flatten in priority order, dedupe identical URLs (berlin/sadie often
  // fall back to the zendaya URL server-side).
  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const r of settled) {
    if (r.status !== "fulfilled" || !r.value) continue;
    for (const s of r.value) {
      if (!s.link || seen.has(s.link)) continue;
      seen.add(s.link);
      streams.push(s);
    }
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

  return applySettings(ordered, settings);
};
