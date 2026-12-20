import { ProviderContext, Stream } from "../types";
import {
  PLAY_HEADER_VARIANTS,
  PLAY_LANES,
  BROWSER_UA,
  bucketForHeight,
  fetchLane,
  fetchSubtitles,
  parseNfLink,
  qualityHeight,
  streamHeaders,
  streamKind,
  NfParsedLink,
} from "./nf";

interface NfSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<NfSettings> {
  const fallback: NfSettings = {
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

function applySettings(streams: Stream[], settings: NfSettings): Stream[] {
  if (!streams.length) return streams;
  let filtered = streams.filter((s) => {
    const bucket = bucketForHeight(heightOf(s));
    return bucket === undefined || settings.allowedResolutions.indexOf(bucket) !== -1;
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

function heightFromUrl(url: string): number | undefined {
  const s = String(url || "");
  const m =
    s.match(/[^a-z0-9](\d{3,4})p(?:[^a-z0-9]|$)/i) || s.match(/x(\d{3,4})(?:[^0-9]|$)/i);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return isNaN(n) ? undefined : n;
}

function laneServerLabel(src: any, fallback: string): string {
  const raw = String(src.label || src.server || fallback || "NFlixTV").trim();
  // "VseeBoxV6 (1080p)" -> "VseeBoxV6"; "Elite (4K-FILE-MKV)" -> "Elite"
  const clean = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return clean || fallback;
}

async function resolveStreams(
  providerContext: ProviderContext,
  parsed: NfParsedLink,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  // Fetch every verified lane in parallel; lanes fail independently.
  // If a whole round comes back empty (e.g. the app HTTP stack mangled a
  // header the fleet front insists on), retry with the next header shape.
  let laneResults: Array<{ label: string; sources: any[] }> = [];
  for (const variant of PLAY_HEADER_VARIANTS) {
    laneResults = await Promise.all(
      PLAY_LANES.map(({ lane, label }) =>
        fetchLane(providerContext, lane, parsed, signal, variant)
          .then((sources) => ({ label, sources }))
          .catch(() => ({ label, sources: [] as any[] })),
      ),
    );
    if (laneResults.some((r) => r.sources.length)) break;
  }

  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const { label, sources } of laneResults) {
    for (const src of sources) {
      if (!src || typeof src !== "object") continue;
      const rawUrl = String(src.url || src.directUrl || src.hlsUrl || src.playlistPath || "");
      if (!rawUrl || seen.has(rawUrl)) continue;
      seen.add(rawUrl);
      const h =
        (typeof src.quality_height === "number" ? src.quality_height : undefined) ||
        qualityHeight(src.quality) ||
        qualityHeight(src.progressiveQuality) ||
        heightFromUrl(rawUrl);
      const headers: Record<string, string> = streamHeaders();
      if (src.referer) headers.Referer = String(src.referer);
      if (src.origin) headers.Origin = String(src.origin);
      streams.push({
        server: laneServerLabel(src, label),
        link: rawUrl,
        type: streamKind(rawUrl, src.kind || src.type),
        quality: h ? bucketForHeight(h) : undefined,
        headers,
      });
    }
  }

  if (!streams.length) {
    return resolveCrossFallbacks(
      providerContext,
      parsed.kind,
      parsed.id,
      parsed.kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : undefined,
      parsed.kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : undefined,
      signal,
      withSubtitles,
    );
  }
  if (withSubtitles !== false) {
    const subs = await fetchSubtitles(providerContext, parsed, signal);
    if (subs.length) {
      for (const s of streams) s.subtitles = subs;
    }
  }
  // Probe-filter the primary lanes too: dead links (e.g. Elite 410s)
  // must not come back as the first server. Fail-open probes keep
  // slow-but-alive streams; only clear failures are dropped.
  const playable = await fbFilterPlayable(providerContext, streams);
  if (playable.length) return playable;
  return resolveCrossFallbacks(
    providerContext,
    parsed.kind,
    parsed.id,
    parsed.kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : undefined,
    parsed.kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : undefined,
    signal,
    withSubtitles,
  );
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every NFlixTV lane round returns nothing. Results are
// playability-filtered so dead links never surface as servers.
// ---------------------------------------------------------------------------

const FB_CYNEVA_API = "https://api.cyneva.space";
const FB_FAMILY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const FB_PLAYER = "https://player.cinezo.live";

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
  const verdicts = await Promise.all(
    streams.slice(0, probeCount).map((s) => fbProbeOk(providerContext, s)),
  );
  return streams.filter((_, i) => i >= probeCount || verdicts[i]);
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
    { "User-Agent": BROWSER_UA, Referer: "https://cyneva.space/", Accept: "application/json" },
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
      const name = String(s.label || s.lang || s.language || "Unknown");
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
    "User-Agent": BROWSER_UA,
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
      type: streamKind(url, src.kind),
      quality: bucketForHeight(h),
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    out.push(stream);
  }
  return out;
}

function fbJenniferSubs(data: any, withSubtitles?: boolean): TextTracks {
  if (withSubtitles === false) return [];
  const subs = Array.isArray(data && data.subtitles) ? data.subtitles : [];
  const tracks: TextTracks = [];
  const seen = new Set<string>();
  for (const s of subs) {
    if (!s || !s.url || seen.has(String(s.url))) continue;
    seen.add(String(s.url));
    const cleanUrl = String(s.url).split(/[?#]/)[0].toLowerCase();
    tracks.push({
      title: String(s.title || s.language || "Unknown"),
      language: String(s.language || s.title || "Unknown"),
      type: cleanUrl.slice(-4) === ".vtt" ? "text/vtt" : "application/x-subrip",
      uri: String(s.url),
    });
  }
  return tracks;
}

/** Family sources: punkflix (Jennifer), flikhub/yenime proxies, vidgold (Anne). */
async function resolveFamilyFallback(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season?: number,
  episode?: number,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const srcH = { "User-Agent": FB_FAMILY_UA, Origin: FB_PLAYER, Referer: `${FB_PLAYER}/` };
  const out: Stream[] = [];
  const seen = new Set<string>();
  const push = (s: Stream) => {
    if (s.link && !seen.has(s.link)) {
      seen.add(s.link);
      out.push(s);
    }
  };
  const hasSE = kind === "tv" && season !== undefined && episode !== undefined;

  // Jennifer (punkflix)
  const jurl =
    kind === "tv" && hasSE
      ? `https://punkflix.net/tv/${id}/${season}/${episode}.json`
      : kind === "tv"
        ? `https://punkflix.net/tv/${id}.json`
        : `https://punkflix.net/movie/${id}.json`;
  const jd = await fbGetJson(providerContext, jurl, srcH, signal);
  if (jd && jd.stream) {
    const rm = String((jd.quality && jd.quality.resolution) || "").match(/x(\d{3,4})/i);
    const quality = bucketForHeight(rm ? parseInt(rm[1], 10) : undefined);
    const subs = fbJenniferSubs(jd, withSubtitles);
    const hlsUrl = jd.stream.hls || jd.stream.original;
    if (hlsUrl) {
      const s: Stream = {
        server: "Jennifer 4K",
        link: String(hlsUrl),
        type: "m3u8",
        quality,
        headers: srcH,
      };
      if (subs.length) s.subtitles = subs;
      push(s);
    }
    const remux = jd.stream.remux;
    if (remux && jd.remux_playable !== false) {
      const container = String(jd.container || "").toLowerCase();
      const s: Stream = {
        server: "Jennifer 4K",
        link: String(remux),
        type: streamKind(String(remux), container === "mkv" ? "mp4" : undefined),
        quality,
        headers: srcH,
      };
      if (container) s.tag = container.toUpperCase();
      if (subs.length) s.subtitles = subs;
      push(s);
    }
  }

  // Zendaya / Scarlet / Berlin (flikhub + yenime JSON sources)
  for (const sourceId of ["zendaya", "scarlet", "berlin"]) {
    const path =
      kind === "tv" && hasSE
        ? `/tv?id=${id}&season=${season}&episode=${episode}&mode=json&sources=${sourceId}&hevc=1`
        : kind === "tv"
          ? `/tv?id=${id}&mode=json&sources=${sourceId}&hevc=1`
          : `/movie?id=${id}&mode=json&sources=${sourceId}&hevc=1`;
    const urls = [
      `https://proxy3.flikhub.net${path}`,
      `https://proxy.yenime.net${path}`,
      `https://proxy1.flikhub.net${path}`,
    ];
    let data: any = null;
    for (const u of urls) {
      data = await fbGetJson(providerContext, u, srcH, signal);
      if (data && data.source) break;
    }
    const src = data && data.source ? data.source : null;
    if (!src) continue;
    const server = src.label ? String(src.label) : sourceId;
    const qualities = src.qualities && typeof src.qualities === "object" ? src.qualities : null;
    if (qualities) {
      const keys = Object.keys(qualities).sort((a, b) => {
        const rank = (k: string) => (k === "4k" ? 2160 : parseInt(k, 10) || 0);
        return rank(b) - rank(a);
      });
      let pushed = false;
      for (const k of keys) {
        const q = qualities[k];
        const qurl = q && q.url ? String(q.url) : "";
        if (!qurl) continue;
        push({
          server,
          link: qurl,
          type: streamKind(qurl),
          quality: k === "4k" ? "2160" : k,
          headers: srcH,
        });
        pushed = true;
      }
      if (pushed) continue;
    }
    if (src.url) {
      const url = String(src.url);
      const kindOf = streamKind(url);
      push({
        server,
        link: url,
        type: kindOf,
        quality: kindOf === "mpd" ? fbHeightFromUrl(url)?.toString() : undefined,
        headers: srcH,
      });
    }
  }

  // Anne (vidgold direct .m3u8, kept only when the body is a playlist)
  const aurl =
    kind === "tv" && hasSE
      ? `https://q.vidgold.vip/pk/tv/${id}/${season}/${episode}/index.m3u8`
      : kind === "tv"
        ? `https://q.vidgold.vip/pk/tv/${id}/index.m3u8`
        : `https://q.vidgold.vip/pk/movie/${id}/index.m3u8`;
  try {
    const res = await providerContext.axios.get(aurl, {
      headers: srcH,
      signal,
      timeout: 15000,
      responseType: "text",
    });
    const text = typeof res.data === "string" ? res.data : "";
    if (text.trim().indexOf("#EXTM3U") === 0) {
      push({ server: "Anne", link: aurl, type: "m3u8", headers: srcH });
    }
  } catch (e) {
    // no Anne source for this title
  }
  return out;
}

async function resolveCrossFallbacks(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number | undefined,
  episode: number | undefined,
  signal: AbortSignal | undefined,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const settled = await Promise.allSettled([
    resolveCynevaFallback(providerContext, kind, id, season, episode, signal, withSubtitles),
    resolveFamilyFallback(providerContext, kind, id, season, episode, signal, withSubtitles),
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
  void type;
  void isDownload;
  const settings = await readSettings(providerContext);
  const parsed = parseNfLink(link);
  if (!parsed.kind || !parsed.id) return [];

  const streams = await resolveStreams(providerContext, parsed, signal, settings.autoSubtitles);
  return applySettings(streams, settings);
};
