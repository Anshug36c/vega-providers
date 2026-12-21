import { ProviderContext, Stream, TextTracks } from "../types";
import { API, apiPostJson, newPlayId, parseKzLink } from "./kz";

// Kaizoku streams resolve through its own keyless API:
//   movies/tv: POST /api/streams/movies/sources/<tmdbId>/resolve?sourceResponse=json
//              body {play:<uuid>, type, season?, episode?}
//              (fresh play id per attempt; server rotates providers)
//   anime:     POST /api/streams/anime/sources/<slug>/resolve?sourceResponse=json
//              body {episode, audio:"sub"|"dub"}
// Returned URLs are proxied with upstream headers embedded in the
// proxy token, so they play as-is. Primary streams are probe-filtered
// (dead servers dropped) after settings are applied.

interface KzSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<KzSettings> {
  const fallback: KzSettings = {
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

function bucketForHeight(h: number | undefined): string {
  if (!h) return "auto";
  if (h >= 1600) return "2160";
  if (h >= 900) return "1080";
  if (h >= 600) return "720";
  if (h >= 400) return "480";
  if (h >= 300) return "360";
  return "240";
}

function applySettings(streams: Stream[], settings: KzSettings): Stream[] {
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

const LANG_NAMES: Record<string, string> = {
  eng: "English",
  en: "English",
  hin: "Hindi",
  hi: "Hindi",
  tam: "Tamil",
  ta: "Tamil",
  tel: "Telugu",
  te: "Telugu",
  ben: "Bengali",
  bn: "Bengali",
  mar: "Marathi",
  mal: "Malayalam",
  kan: "Kannada",
  pan: "Punjabi",
  urd: "Urdu",
  spa: "Spanish",
  es: "Spanish",
  fra: "French",
  fr: "French",
  ara: "Arabic",
  und: "Unknown",
};

function languageName(code: string): string {
  const c = String(code || "").toLowerCase();
  return LANG_NAMES[c] || (code ? String(code) : "Unknown");
}

function buildSubtitles(list: any, settings: KzSettings): TextTracks {
  if (!settings.autoSubtitles || !Array.isArray(list)) return [];
  const subs: TextTracks = [];
  const seen = new Set<string>();
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const uri = String(s.file || s.url || "").trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    const rawLabel = String(s.label || s.lang || s.language || "");
    // Movie subs carry 2-letter codes ("en"); anime subs carry names
    // ("English", "Arabic (Saudi Arabia)") — keep names as-is.
    const name = /^[a-z]{2,3}$/i.test(rawLabel.trim()) ? languageName(rawLabel) : rawLabel || "Unknown";
    const clean = uri.split(/[?#]/)[0].toLowerCase();
    subs.push({
      title: name,
      language: name,
      type: clean.slice(-4) === ".srt" ? "application/x-subrip" : "text/vtt",
      uri,
    });
  }
  return subs;
}

function qualityOf(src: any): string {
  const q = String(src.quality || "").toLowerCase().replace(/p$/, "").trim();
  if (q === "360" || q === "480" || q === "720" || q === "1080" || q === "2160") return q;
  return "auto";
}

function typeOf(src: any, url: string): string {
  const t = String(src.type || "").toLowerCase();
  if (src.isM3U8 || t === "hls" || /\.m3u8(?:[?#]|$)/i.test(url)) return "m3u8";
  if (t === "mpd" || /\.mpd(?:[?#]|$)/i.test(url)) return "mpd";
  return "mp4";
}

interface Resolved {
  sources: any[];
  providerLabel: string;
  subtitles: any;
}

async function resolveMovies(
  providerContext: ProviderContext,
  id: string,
  type: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<Resolved | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const body: any = { play: newPlayId(), type };
    if (type === "tv") {
      body.season = season;
      body.episode = episode;
    }
    let j: any = null;
    try {
      j = await apiPostJson(
        providerContext,
        `/api/streams/movies/sources/${encodeURIComponent(id)}/resolve?sourceResponse=json`,
        body,
        signal,
        90000,
      );
    } catch (e) {
      j = null;
    }
    const sources = j && j.data && j.data.sources;
    if (j && j.success && Array.isArray(sources) && sources.length) {
      return {
        sources,
        providerLabel: String(j.data.provider || "polaris"),
        subtitles: j.data.subtitles,
      };
    }
  }
  return null;
}

async function resolveAnime(
  providerContext: ProviderContext,
  slug: string,
  episode: number,
  audio: string,
  signal?: AbortSignal,
): Promise<Resolved | null> {
  let j: any = null;
  try {
    j = await apiPostJson(
      providerContext,
      `/api/streams/anime/sources/${encodeURIComponent(slug)}/resolve?sourceResponse=json`,
      { episode, audio },
      signal,
      90000,
    );
  } catch (e) {
    j = null;
  }
  const sources = j && j.data && j.data.sources;
  if (j && j.success && Array.isArray(sources) && sources.length) {
    return {
      sources,
      providerLabel: `${String(j.alias || "manu")} (${audio})`,
      subtitles: j.data.subtitles,
    };
  }
  return null;
}

async function probeOk(
  providerContext: ProviderContext,
  s: Stream,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res: any = await providerContext.axios.get(s.link, {
      headers: { Range: "bytes=0-1023" },
      responseType: "text",
      validateStatus: () => true,
      timeout: 10000,
      maxRedirects: 5,
      signal,
    });
    const body = typeof res.data === "string" ? res.data : "";
    if (s.type === "m3u8") return body.trimStart().startsWith("#EXTM3U");
    if (s.type === "mpd") return body.includes("<MPD");
    const status = Number(res.status);
    return status >= 200 && status < 400;
  } catch (e) {
    return false;
  }
}

async function probeFilter(
  providerContext: ProviderContext,
  streams: Stream[],
  signal?: AbortSignal,
): Promise<Stream[]> {
  if (streams.length <= 1) return streams;
  const head = streams.slice(0, 6);
  const tail = streams.slice(6);
  const checked = await Promise.all(
    head.map((s) => probeOk(providerContext, s, signal).then((ok) => (ok ? s : null))),
  );
  const good = checked.filter((s): s is Stream => !!s);
  // Fail-open: if every probe failed (network/probe issues), keep the
  // original order rather than returning nothing.
  return good.length ? [...good, ...tail] : streams;
}

export const getStream = async function ({
  link,
  providerContext,
  signal,
}: {
  link: string;
  type?: string;
  providerValue?: string;
  providerContext: ProviderContext;
  signal?: AbortSignal;
  isDownload?: boolean;
}): Promise<Stream[]> {
  const parsed = parseKzLink(link);
  if (!parsed.kind) return [];

  const settings = await readSettings(providerContext);

  let resolved: Resolved | null = null;
  if (parsed.kind === "anime") {
    const slug = parsed.slug || parsed.id;
    const episode = parsed.episode && parsed.episode > 0 ? parsed.episode : 1;
    if (!slug) return [];
    resolved = await resolveAnime(providerContext, slug, episode, "sub", signal);
    if (!resolved) resolved = await resolveAnime(providerContext, slug, episode, "dub", signal);
    if (!resolved) resolved = await resolveAnime(providerContext, slug, episode, "sub", signal);
  } else {
    if (!parsed.id) return [];
    resolved = await resolveMovies(
      providerContext,
      parsed.id,
      parsed.kind,
      parsed.season && parsed.season > 0 ? parsed.season : 1,
      parsed.episode && parsed.episode > 0 ? parsed.episode : 1,
      signal,
    );
  }
  if (!resolved || !resolved.sources.length) return [];

  const subs = buildSubtitles(resolved.subtitles, settings);

  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const src of resolved.sources) {
    if (!src || typeof src !== "object") continue;
    const url = String(src.url || "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const serverName = String(src.server || "").trim();
    const stream: Stream = {
      server: `Kaizoku ${resolved.providerLabel}${serverName ? ` · ${serverName}` : ""}`,
      link: url,
      type: typeOf(src, url),
      quality: qualityOf(src),
    };
    if (subs.length) stream.subtitles = subs;
    streams.push(stream);
  }
  if (!streams.length) return [];

  const configured = applySettings(streams, settings);
  return probeFilter(providerContext, configured, signal);
};
