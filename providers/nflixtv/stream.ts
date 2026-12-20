import { ProviderContext, Stream } from "../types";
import {
  PLAY_HEADER_VARIANTS,
  PLAY_LANES,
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

  if (streams.length && withSubtitles !== false) {
    const subs = await fetchSubtitles(providerContext, parsed, signal);
    if (subs.length) {
      for (const s of streams) s.subtitles = subs;
    }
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
  const parsed = parseNfLink(link);
  if (!parsed.kind || !parsed.id) return [];

  const streams = await resolveStreams(providerContext, parsed, signal, settings.autoSubtitles);
  return applySettings(streams, settings);
};
