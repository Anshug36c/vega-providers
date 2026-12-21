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
        30000,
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
      30000,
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
    // Network/timeout: unknown, keep the stream (definitive HTTP
    // failures above still drop it).
    return true;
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
  const verdicts: Array<boolean | undefined> = new Array(head.length).fill(undefined);
  let done = 0;
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        resolve();
      }
    };
    head.forEach((s, i) => {
      probeOk(providerContext, s, signal).then(
        (ok) => {
          verdicts[i] = ok;
          done++;
          if (done >= head.length) return finish();
          // Early exit: once the first surviving stream is verified
          // and at least one further verdict is in, stop waiting on
          // slow probes (undecided streams stay, unprobed).
          let firstOk = -1;
          for (let j = 0; j < head.length; j++) {
            if (verdicts[j] === undefined) break;
            if (verdicts[j]) {
              firstOk = j;
              break;
            }
          }
          if (firstOk >= 0 && done >= Math.min(head.length, firstOk + 2)) finish();
        },
        () => {
          verdicts[i] = true;
          done++;
          if (done >= head.length) finish();
        },
      );
    });
  });
  // Fail-open: if every decided probe failed, keep the original
  // order rather than returning nothing.
  if (verdicts.every((v) => v === false)) return streams;
  return [...head.filter((_, i) => verdicts[i] !== false), ...tail];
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
  const probed = await probeFilter(providerContext, configured, signal);
  return fbValidateSubtitles(providerContext, probed, signal);
};
