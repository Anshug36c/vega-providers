import { ProviderContext, Stream, TextTracks } from "../types";
import {
  bucketForHeight,
  fetchCerezaStreams,
  fetchVidnestStreams,
  fetchVidrockEntries,
  fetchVidrockSubtitles,
  languageName,
  parseBxLink,
  qualityHeight,
  streamHeaders,
  streamKind,
} from "./bx";

interface BxSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<BxSettings> {
  const fallback: BxSettings = {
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

function applySettings(streams: Stream[], settings: BxSettings): Stream[] {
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

/** Height hint from a CDN path like /720/ or a "720p" token. */
function heightFromUrl(url: string): number | undefined {
  const m = url.match(/\/(\d{3,4})(?:\/|p\/|index)/);
  if (m) return parseInt(m[1], 10);
  return qualityHeight(url);
}

async function resolveVidrockStreams(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseBxLink>,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const kind = parsed.kind as "movie" | "tv";
  const id = parsed.id;
  const season = kind === "tv" ? parsed.season && parsed.season > 0 ? parsed.season : 1 : 1;
  const episode = kind === "tv" ? parsed.episode && parsed.episode > 0 ? parsed.episode : 1 : 1;

  let entries: Awaited<ReturnType<typeof fetchVidrockEntries>>;
  try {
    entries = await fetchVidrockEntries(providerContext, kind, id, season, episode, signal);
  } catch (e) {
    return [];
  }
  if (!entries.length) return [];

  // English-audio servers first (stable), then others.
  const isEnglish = (lang: string) => {
    const l = String(lang || "").toLowerCase();
    return l === "" || l === "english" || l === "en";
  };
  entries = [
    ...entries.filter((e) => isEnglish(e.language)),
    ...entries.filter((e) => !isEnglish(e.language)),
  ];

  const headers = streamHeaders();
  const { axios } = providerContext;

  let subs: TextTracks = [];
  if (withSubtitles !== false) {
    const tracks = await fetchVidrockSubtitles(providerContext, kind, id, season, episode, signal);
    subs = tracks.map((t) => {
      const name = languageName(t.label) || t.label || "Unknown";
      const cleanUrl = t.file.split(/[?#]/)[0].toLowerCase();
      return {
        title: name,
        language: name,
        type: cleanUrl.slice(-4) === ".vtt" ? "text/vtt" : "application/x-subrip",
        uri: t.file,
      };
    });
  }

  const streams: Stream[] = [];
  const seen = new Set<string>();
  const pushStream = (server: string, url: string, type: string, height?: number) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    const stream: Stream = {
      server,
      link: url,
      type,
      quality: height ? bucketForHeight(height) : undefined,
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    streams.push(stream);
  };

  for (const entry of entries) {
    const serverName =
      entry.language && !isEnglish(entry.language)
        ? `${entry.name} (${entry.language})`
        : entry.name;
    const url = entry.url;
    const lower = url.toLowerCase();
    const entryType = String(entry.type || "").toLowerCase();

    if (entryType === "mp4" || lower.indexOf(".mp4") !== -1) {
      pushStream(serverName, url, "mp4", heightFromUrl(url));
      continue;
    }
    if (entryType === "hls" || lower.indexOf(".m3u8") !== -1) {
      pushStream(serverName, url, "m3u8", heightFromUrl(url));
      continue;
    }
    // Possibly a JSON playlist of direct files: [{url, resolution}, ...]
    try {
      const res = await axios.get(url, { headers, signal, timeout: 15000 });
      const data = res.data;
      if (Array.isArray(data) && data.length) {
        let added = false;
        for (const item of data) {
          if (item && item.url) {
            const h =
              typeof item.resolution === "number"
                ? item.resolution
                : qualityHeight(String(item.resolution || "")) || heightFromUrl(String(item.url));
            pushStream(serverName, String(item.url), streamKind(String(item.url)), h);
            added = true;
          }
        }
        if (added) continue;
      }
    } catch (e) {
      // fall through: treat as hls candidate below
    }
    pushStream(serverName, url, streamKind(url), heightFromUrl(url));
  }

  return streams;
}

// Vidnest/Cereza fallback used only when Vidrock yields no streams.
async function resolveFallbackStreams(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseBxLink>,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const kind = parsed.kind as "movie" | "tv";
  const id = parsed.id;
  const season = kind === "tv" ? parsed.season && parsed.season > 0 ? parsed.season : 1 : 1;
  const episode = kind === "tv" ? parsed.episode && parsed.episode > 0 ? parsed.episode : 1 : 1;

  const result =
    (await fetchVidnestStreams(providerContext, kind, id, season, episode, signal).catch(
      () => null,
    )) ||
    (await fetchCerezaStreams(providerContext, kind, id, season, episode, signal).catch(
      () => null,
    ));
  if (!result || !result.sources.length) return [];

  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
    Origin: "https://basementx.pro",
    Referer: "https://basementx.pro/",
  };

  let subs: TextTracks = [];
  if (withSubtitles !== false && result.subtitles.length) {
    subs = result.subtitles.map((t) => {
      const name = languageName(t.label) || t.label || "Unknown";
      const cleanUrl = t.file.split(/[?#]/)[0].toLowerCase();
      return {
        title: name,
        language: name,
        type: cleanUrl.slice(-4) === ".vtt" ? "text/vtt" : "application/x-subrip",
        uri: t.file,
      };
    });
  }

  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const src of result.sources) {
    const url = src.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const h = qualityHeight(src.quality || "") || heightFromUrl(url);
    const stream: Stream = {
      server: result.server,
      link: url,
      type: streamKind(url),
      quality: h ? bucketForHeight(h) : undefined,
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    streams.push(stream);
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
  void type;
  void isDownload;
  const settings = await readSettings(providerContext);
  const parsed = parseBxLink(link);
  if (!parsed.kind || !parsed.id) return [];

  const streams = await resolveVidrockStreams(providerContext, parsed, signal, settings.autoSubtitles);
  if (streams.length) return applySettings(streams, settings);

  // Vidrock returned nothing (its CDN may be unreachable on this network):
  // fall back to the site's other resolvers — Vidnest, then Cereza.
  try {
    const fallback = await resolveFallbackStreams(
      providerContext,
      parsed,
      signal,
      settings.autoSubtitles,
    );
    if (fallback.length) return applySettings(fallback, settings);
  } catch (e) {}
  return [];
};
