import { ProviderContext, SkipInterval, Stream, TextTracks } from "../types";
import {
  CATEGORY_PREF,
  capProvider,
  fetchPipeEpisodes,
  fetchPipeSources,
  orderedProviders,
  parseMrLink,
  providerEpisodes,
  streamHeaders,
  streamKind,
} from "./mr";

interface MrSettings {
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<MrSettings> {
  const fallback: MrSettings = { autoSubtitles: true };
  try {
    const kv: any = (providerContext as any).kvStore;
    if (!kv || typeof kv.get !== "function") return fallback;
    const autoSubtitles = await kv.get("autoSubtitles");
    return {
      autoSubtitles:
        autoSubtitles === undefined || autoSubtitles === null ? true : !!autoSubtitles,
    };
  } catch (e) {
    return fallback;
  }
}

function qualityBucket(label: any): string | undefined {
  const s = String(label || "").toLowerCase();
  const m = s.match(/(\d{3,4})/);
  if (!m) return undefined;
  const h = parseInt(m[1], 10);
  if (h >= 2000) return "2160";
  if (h >= 1000) return "1080";
  if (h >= 700) return "720";
  if (h >= 450) return "480";
  return "360";
}

function heightOf(stream: Stream): number {
  const h = parseInt(String(stream.quality || ""), 10);
  return isNaN(h) ? 0 : h;
}

function toTextTracks(
  subs: any[],
  withSubtitles: boolean,
): TextTracks {
  if (!withSubtitles) return [];
  const out: TextTracks = [];
  const seen = new Set<string>();
  for (const s of subs || []) {
    if (!s) continue;
    const uri = String(s.file || s.url || s.uri || "");
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    const label = String(s.label || s.lang || s.language || "Unknown").trim() || "Unknown";
    out.push({
      title: label,
      language: label,
      type: uri.split(/[?#]/)[0].toLowerCase().slice(-4) === ".vtt" ? "text/vtt" : "application/x-subrip",
      uri,
    });
  }
  return out;
}

function toSkip(range: any, title: string): SkipInterval | null {
  if (!range || typeof range !== "object") return null;
  const fromRaw = range.start !== undefined ? range.start : range.from;
  const toRaw = range.end !== undefined ? range.end : range.to;
  const from = typeof fromRaw === "number" ? fromRaw : parseFloat(String(fromRaw || ""));
  const to = typeof toRaw === "number" ? toRaw : parseFloat(String(toRaw || ""));
  if (isNaN(from) || isNaN(to) || to <= from || from < 0) return null;
  return { title, from, to };
}

/** Resolve episodeId/provider/category when the link only carries ep number. */
async function resolveEpisode(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseMrLink>,
  signal?: AbortSignal,
): Promise<{ episodeId: string; provider: string; category: string } | null> {
  if (parsed.episodeId && parsed.provider && parsed.category) {
    return { episodeId: parsed.episodeId, provider: parsed.provider, category: parsed.category };
  }
  if (!parsed.anilistId || !parsed.episode) return null;

  const data = await fetchPipeEpisodes(providerContext, parsed.anilistId, signal);
  const providers = orderedProviders(data);
  const wantProvider = parsed.provider || "";
  const ordered = wantProvider
    ? [wantProvider, ...providers.filter((p) => p !== wantProvider)]
    : providers;

  for (const provider of ordered) {
    const categories = parsed.category
      ? [parsed.category, ...CATEGORY_PREF.filter((c) => c !== parsed.category)]
      : CATEGORY_PREF;
    for (const category of categories) {
      const list = providerEpisodes(data, provider, category);
      const found = list.find(
        (e) => parseFloat(String(e && e.number)) === parsed.episode,
      );
      if (found && found.id) {
        return { episodeId: String(found.id), provider, category };
      }
    }
  }
  return null;
}

export const getStream = async function ({
  link,
  signal,
  providerContext,
}: {
  link: string;
  type: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  const parsed = parseMrLink(link);
  if (!parsed.anilistId) return [];

  let target: { episodeId: string; provider: string; category: string } | null;
  try {
    target = await resolveEpisode(providerContext, parsed, signal);
  } catch (e) {
    return [];
  }
  if (!target) return [];

  let data: any;
  try {
    data = await fetchPipeSources(
      providerContext,
      {
        episodeId: target.episodeId,
        provider: target.provider,
        category: target.category,
        anilistId: parsed.anilistId,
      },
      signal,
    );
  } catch (e) {
    return [];
  }
  if (!data) return [];

  const rawStreams: any[] = Array.isArray(data.streams)
    ? data.streams
    : Array.isArray(data.sources)
      ? data.sources
      : [];
  if (!rawStreams.length && typeof data.url === "string") rawStreams.push({ url: data.url });
  if (!rawStreams.length) return [];

  const settings = await readSettings(providerContext);
  const headers = streamHeaders();
  const subs = toTextTracks(
    Array.isArray(data.subtitles) ? data.subtitles : Array.isArray(data.tracks) ? data.tracks : [],
    settings.autoSubtitles,
  );
  const skip: SkipInterval[] = [];
  const intro = toSkip(data.intro, "Intro");
  if (intro) skip.push(intro);
  const outro = toSkip(data.outro, "Outro");
  if (outro) skip.push(outro);

  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const s of rawStreams) {
    if (!s) continue;
    const url = String(s.url || s.file || s.link || "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const declaredType = String(s.type || "").toLowerCase();
    const stream: Stream = {
      server: capProvider(target.provider),
      link: url,
      type: declaredType === "hls" ? "m3u8" : streamKind(url),
      quality: qualityBucket(s.quality),
      headers,
      tag: target.category.toUpperCase(),
    };
    if (subs.length) stream.subtitles = subs;
    if (skip.length) stream.skip = skip;
    streams.push(stream);
  }

  streams.sort((a, b) => heightOf(b) - heightOf(a));
  return streams;
};
