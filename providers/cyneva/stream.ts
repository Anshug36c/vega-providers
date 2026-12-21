import { ProviderContext, Stream, TextTracks } from "../types";
import {
  absUrl,
  bucketForHeight,
  fetchStreams,
  parseCyLink,
  qualityHeight,
  streamHeaders,
  streamKind,
  toTextTrackList,
} from "./cy";

interface CySettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<CySettings> {
  const fallback: CySettings = {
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

function applySettings(streams: Stream[], settings: CySettings): Stream[] {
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

function isEnglishSource(src: any): boolean {
  if (!src || !Array.isArray(src.languages) || !src.languages.length) return true;
  for (const l of src.languages) {
    const v = String(l || "").toLowerCase();
    if (v === "en" || v === "english") return true;
  }
  return false;
}

async function resolveStreams(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseCyLink>,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const kind = parsed.kind as "movie" | "tv";
  const season = kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : 1;
  const episode = kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : 1;

  let data: any;
  try {
    data = await fetchStreams(providerContext, kind, parsed.id, season, episode, signal);
  } catch (e) {
    return [];
  }

  const sources = Array.isArray(data && data.sources) ? data.sources : [];
  if (!sources.length) return [];

  const subs: TextTracks = toTextTrackList(data.subtitles, withSubtitles !== false);
  const headers = streamHeaders();

  // English-audio sources first (stable), then others; the API already
  // ranks by quality within each group.
  const ordered = [
    ...sources.filter(isEnglishSource),
    ...sources.filter((s: any) => !isEnglishSource(s)),
  ];

  const streams: Stream[] = [];
  const seen = new Set<string>();
  for (const src of ordered) {
    if (!src || typeof src !== "object") continue;
    const rawUrl = String(src.url || src.playlist || src.file || "");
    if (!rawUrl) continue;
    const url = absUrl(rawUrl);
    if (seen.has(url)) continue;
    seen.add(url);
    const h =
      (typeof src.resolution === "number" ? src.resolution : undefined) ||
      qualityHeight(src.quality) ||
      heightFromUrl(url);
    const stream: Stream = {
      server: String(src.serverName || src.providerLabel || src.providerId || "Cyneva"),
      link: url,
      type: streamKind(url, src.kind),
      quality: h ? bucketForHeight(h) : undefined,
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    streams.push(stream);
  }
  return streams;
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when Cyneva's own API returns no sources. Results are
// playability-filtered so dead links never surface as servers.
// ---------------------------------------------------------------------------

const FB_NF_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FB_FAMILY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const FB_PLAYER = "https://player.cinezo.live";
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
      push({
        server,
        link: url,
        type: streamKind(url),
        quality: streamKind(url) === "mpd" ? fbHeightFromUrl(url)?.toString() : undefined,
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
  // Title lookup and lease are independent round trips — fetch both
  // in parallel instead of serially.
  const [meta, lease] = await Promise.all([
    title
      ? Promise.resolve<any>(null)
      : fbGetJson(
          providerContext,
          `${FB_NFLIX_BASE}/api/tmdb/${kind}/${encodeURIComponent(id)}`,
          baseH,
          signal,
        ).catch(() => null),
    fbGetJson(
      providerContext,
      `${FB_NFLIX_BASE}/api/play-lease?id=${encodeURIComponent(id)}`,
      baseH,
      signal,
    ).catch(() => null),
  ]);
  if (!title && meta) {
    const nm = meta.name || meta.title;
    if (nm) title = String(nm);
    const yr = meta.first_air_date || meta.release_date;
    if (!year && yr) year = String(yr).slice(0, 4);
  }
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
      type: streamKind(url, s.kind || s.type),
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
    resolveFamilyFallback(providerContext, kind, id, season, episode, signal, withSubtitles),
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
  void type;
  void isDownload;
  const settings = await readSettings(providerContext);
  const parsed = parseCyLink(link);
  if (!parsed.kind || !parsed.id) return [];

  let streams = await resolveStreams(providerContext, parsed, signal, settings.autoSubtitles);
  if (streams.length) streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    const fb = await resolveCrossFallbacks(
      providerContext,
      parsed.kind as string,
      parsed.id,
      parsed.kind === "tv" ? parsed.season || 1 : undefined,
      parsed.kind === "tv" ? parsed.episode || 1 : undefined,
      "",
      "",
      signal,
      settings.autoSubtitles,
    );
    return fbValidateSubtitles(providerContext, applySettings(fb, settings), signal);
  }
  return fbValidateSubtitles(providerContext, applySettings(streams, settings), signal);
};
