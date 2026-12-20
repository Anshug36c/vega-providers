import { ProviderContext, SkipInterval, Stream, TextTracks } from "../types";
import {
  fetchAnimeDetail,
  fetchMegaSources,
  fetchServers,
  parseAniLink,
  streamHeaders,
  streamKind,
} from "./an";

interface AniSettings {
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<AniSettings> {
  const fallback: AniSettings = { autoSubtitles: true };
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

function toTextTracks(
  tracks: Array<{ file?: string; label?: string; kind?: string; language?: string }>,
  withSubtitles: boolean,
): TextTracks {
  if (!withSubtitles) return [];
  const out: TextTracks = [];
  const seen = new Set<string>();
  for (const t of tracks || []) {
    if (!t || !t.file) continue;
    const kind = String(t.kind || "").toLowerCase();
    if (kind && kind !== "captions" && kind !== "subtitles") continue;
    const uri = String(t.file);
    if (seen.has(uri)) continue;
    seen.add(uri);
    const label = String(t.label || t.language || "Unknown").trim() || "Unknown";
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
  if (!range) return null;
  const from = typeof range.start === "number" ? range.start : parseFloat(String(range.start || ""));
  const to = typeof range.end === "number" ? range.end : parseFloat(String(range.end || ""));
  if (isNaN(from) || isNaN(to) || to <= from || from < 0) return null;
  return { title, from, to };
}

/** Resolve the aniyan chapter id for a stream link. */
async function resolveChapterId(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseAniLink>,
  signal?: AbortSignal,
): Promise<string> {
  if (parsed.chapterId) return parsed.chapterId;

  const wantEp = parsed.episode && parsed.episode > 0 ? parsed.episode : 1;
  const detail: any = await fetchAnimeDetail(providerContext, parsed.slug, signal);
  if (!detail) return "";
  const chapters: any[] = Array.isArray(detail.chapters) ? detail.chapters : [];

  const found =
    chapters.find((c) => parseFloat(String(c && c.chapter_number)) === wantEp) || null;
  const pick = found || chapters[chapters.length - 1] || null;
  if (pick && pick.id !== undefined && pick.id !== null) return String(pick.id);

  if (detail.latest_sid !== undefined && detail.latest_sid !== null && String(detail.latest_sid) !== "") {
    return String(detail.latest_sid);
  }
  return "";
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
  const parsed = parseAniLink(link);
  if (!parsed.slug) return [];

  let chapterId: string;
  try {
    chapterId = await resolveChapterId(providerContext, parsed, signal);
  } catch (e) {
    return [];
  }
  if (!chapterId) return [];

  let servers: { sub: any[]; dub: any[] };
  try {
    servers = await fetchServers(providerContext, chapterId, signal);
  } catch (e) {
    return [];
  }

  const entries: Array<{ name: string; link: string; bucket: string }> = [];
  const seenLinks = new Set<string>();
  for (const bucket of ["sub", "dub"] as const) {
    for (const s of servers[bucket] || []) {
      if (!s || !s.link) continue;
      const u = String(s.link);
      if (seenLinks.has(u)) continue;
      seenLinks.add(u);
      entries.push({ name: String(s.name || "Megaplay"), link: u, bucket });
    }
  }
  if (!entries.length) return [];

  const settings = await readSettings(providerContext);
  const headers = streamHeaders();

  const resolved = await Promise.all(
    entries.map(async (entry) => {
      const src = await fetchMegaSources(providerContext, entry.link, entry.bucket, signal);
      if (!src || !src.file) return null;
      const stream: Stream = {
        server: entry.name,
        link: src.file,
        type: streamKind(src.file),
        headers,
      };
      const tag = entry.bucket.toUpperCase();
      stream.tag = tag;
      const subs = toTextTracks(src.tracks, settings.autoSubtitles);
      if (subs.length) stream.subtitles = subs;
      const skip: SkipInterval[] = [];
      const intro = toSkip(src.intro, "Intro");
      if (intro) skip.push(intro);
      const outro = toSkip(src.outro, "Outro");
      if (outro) skip.push(outro);
      if (skip.length) stream.skip = skip;
      return stream;
    }),
  );

  return resolved.filter((s): s is Stream => !!s);
};
