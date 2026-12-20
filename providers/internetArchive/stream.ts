import { ProviderContext, Stream } from "../types";
import {
  bucketForHeight,
  dedupePlayableFiles,
  downloadUrl,
  fetchMetadata,
  inferHeight,
  parseIaLink,
  playableKind,
  subtitleTracks,
} from "./ia";

interface IaSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<IaSettings> {
  const fallback: IaSettings = {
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
      autoSubtitles: autoSubtitles === undefined || autoSubtitles === null ? true : !!autoSubtitles,
    };
  } catch (e) {
    return fallback;
  }
}

function applySettings(streams: Stream[], settings: IaSettings, isDownload: boolean): Stream[] {
  if (!streams.length) return streams;

  // Filter by the user's allowed resolution buckets — but never filter the
  // list down to nothing (e.g. an item that only has a 240p encode).
  let filtered = streams.filter((s) => {
    const h = parseInt(String(s.quality || ""), 10);
    const bucket = isNaN(h) ? "auto" : bucketForHeight(h);
    return bucket === "auto" || settings.allowedResolutions.indexOf(bucket) !== -1;
  });
  if (!filtered.length) filtered = streams;

  // Preferred quality goes first. For downloads the app uses the first
  // server for Quick Download, so for downloads the chosen quality must
  // win over the streaming-first ordering too.
  if (settings.preferredQuality && settings.preferredQuality !== "auto") {
    const idx = filtered.findIndex((s) => {
      const h = parseInt(String(s.quality || ""), 10);
      return !isNaN(h) && bucketForHeight(h) === settings.preferredQuality;
    });
    if (idx > 0) {
      const [picked] = filtered.splice(idx, 1);
      filtered.unshift(picked);
    }
  }
  return filtered;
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
  const { identifier, filename } = parseIaLink(link);
  if (!identifier) return [];

  // Single-file link (an episode, from episodes.ts): play exactly that file.
  // Metadata is only fetched to find its height + matching subtitles; the
  // stream is still returned if that request fails.
  if (filename) {
    const kind = playableKind({ name: filename }) || "mp4";
    const stream: Stream = {
      server: "Internet Archive",
      link: downloadUrl(identifier, filename),
      type: kind,
      quality: inferHeight({ name: filename }) ? String(inferHeight({ name: filename })) : undefined,
    };
    try {
      const { files } = await fetchMetadata(providerContext, identifier, signal);
      const match = files.find((f) => f.name === filename);
      if (match && inferHeight(match)) stream.quality = String(inferHeight(match));
      if (settings.autoSubtitles) {
        const subs = subtitleTracks(identifier, files, filename);
        if (subs.length) stream.subtitles = subs;
      }
    } catch (e) {
      // keep the bare stream
    }
    return [stream];
  }

  // Whole-item link (a movie): return every distinct encode as a server.
  const { files } = await fetchMetadata(providerContext, identifier, signal);
  const playable = dedupePlayableFiles(files);
  if (!playable.length) return [];

  const subs = settings.autoSubtitles ? subtitleTracks(identifier, files) : [];

  const built: Stream[] = playable.map((f) => {
    const kind = playableKind(f) || "mp4";
    const h = inferHeight(f);
    const stream: Stream = {
      server: "Internet Archive",
      link: downloadUrl(identifier, f.name as string),
      type: kind,
      quality: h ? String(h) : undefined,
    };
    if (subs.length) stream.subtitles = subs;
    return stream;
  });

  // Streaming: adaptive m3u8 first, then MP4/WebM best height first
  // (dedupePlayableFiles already returns non-m3u8 files in that order).
  // Download: best-quality direct file first (Quick Download uses server
  // #1), m3u8 last. All servers are always returned either way.
  if (isDownload) {
    built.sort((a, b) => {
      if (a.type === "m3u8" && b.type !== "m3u8") return 1;
      if (b.type === "m3u8" && a.type !== "m3u8") return -1;
      const ha = parseInt(String(a.quality || "0"), 10) || 0;
      const hb = parseInt(String(b.quality || "0"), 10) || 0;
      return hb - ha;
    });
  } else {
    built.sort((a, b) => {
      if (a.type === "m3u8" && b.type !== "m3u8") return -1;
      if (b.type === "m3u8" && a.type !== "m3u8") return 1;
      const ha = parseInt(String(a.quality || "0"), 10) || 0;
      const hb = parseInt(String(b.quality || "0"), 10) || 0;
      return hb - ha;
    });
  }

  return applySettings(built, settings, !!isDownload);
};
