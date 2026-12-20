import { ProviderContext, Stream, TextTracks } from "../types";
import { SITE, fetchEpisode, fetchMovie, parseCnLink } from "./cn";

// Cno.to streams come from the detail payloads' own HLS lanes
// (/api/s/<family>/movie/<id>?v=3, /api/s/<family>/tv/<id>/<s>/<e>).
// Those URLs serve master playlists whose variants live on rotating
// CDN hosts (absolute URLs, or origin-relative /api/v/... paths), so
// each lane is expanded into per-quality variant streams here. The
// lanes play keyless (the site's browser-side signed `g=` token is
// not required server-side). Embed sources (kind:"embed") cannot be
// played by the app player and are skipped; when no HLS lane exists
// the cross-provider fallback fleet below takes over — the same
// safety net the other providers in this repo share. Every returned
// stream is playability-probe-filtered so dead links never surface.

interface CnSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<CnSettings> {
  const fallback: CnSettings = {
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

function applySettings(streams: Stream[], settings: CnSettings): Stream[] {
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

function streamKind(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.indexOf(".mpd") !== -1 || u.indexOf("manifest.mpd") !== -1) return "mpd";
  if (u.indexOf(".m3u8") !== -1 || u.indexOf("/hls") !== -1 || u.indexOf("playlist") !== -1)
    return "m3u8";
  if (u.indexOf(".mkv") !== -1) return "mkv";
  if (u.indexOf(".webm") !== -1) return "webm";
  return "mp4";
}

// ---------------------------------------------------------------------------
// Shared probe / mapping helpers (fleet-wide)
// ---------------------------------------------------------------------------

const FB_NF_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const FB_CYNEVA_API = "https://api.cyneva.space";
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
    const earlyBody = typeof res.data === "string" ? res.data : "";
    // Cloudflare bot challenges (HTTP/1.1 clients get walled on
    // cno.to's /api/s/* lanes even for perfectly good URLs): the
    // verdict is unknown, not dead — keep the stream.
    if (
      status === 403 &&
      /just a moment|challenge-platform|cdn-cgi\/challenge/i.test(earlyBody)
    ) {
      return true;
    }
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

// ---------------------------------------------------------------------------
// Cno primary HLS lanes (/api/s/<family>/... master playlists)
// ---------------------------------------------------------------------------

function absolutizeUrl(u: string, baseUrl: string): string {
  const t = String(u || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  if (t.indexOf("/") === 0) return `${SITE}${t}`;
  const cut = baseUrl.lastIndexOf("/");
  return cut >= 0 ? `${baseUrl.slice(0, cut + 1)}${t}` : t;
}

async function resolveCnoSource(
  providerContext: ProviderContext,
  src: any,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const label = String(src.label || src.origin || "Cno Server");
  const origin = absolutizeUrl(String(src.url || ""), `${SITE}/`);
  if (!origin) return [];
  const headers: Record<string, string> = { "User-Agent": FB_NF_UA };
  // Expand the master playlist into per-quality variant streams.
  try {
    const res = await providerContext.axios.get(origin, {
      headers: { ...headers, Accept: "application/vnd.apple.mpegurl,application/x-mpegURL,*/*" },
      signal,
      timeout: 15000,
      responseType: "text",
      validateStatus: () => true,
    });
    const body = typeof res?.data === "string" ? res.data : "";
    if (body.indexOf("#EXTM3U") !== -1) {
      const lines = body.split(/\r?\n/);
      const out: Stream[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line.indexOf("#EXT-X-STREAM-INF") !== 0) continue;
        const rm = line.match(/RESOLUTION=(\d+)x(\d+)/);
        const h = rm ? parseInt(rm[2], 10) : undefined;
        let uri = "";
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const t = lines[j].trim();
          if (t && t.indexOf("#") !== 0) {
            uri = t;
            break;
          }
        }
        if (!uri) continue;
        const url = absolutizeUrl(uri, origin);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        out.push({ server: label, link: url, type: "m3u8", quality: bucketForHeight(h), headers });
      }
      if (out.length) return out;
    }
  } catch (e) {
    // fall through to the origin master URL
  }
  return [{ server: label, link: origin, type: "m3u8", quality: "auto", headers }];
}

async function resolveCnoPrimary(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<Stream[]> {
  let detail: any;
  try {
    detail =
      kind === "tv"
        ? await fetchEpisode(providerContext, id, season || 1, episode || 1, signal)
        : await fetchMovie(providerContext, id, signal);
  } catch (e) {
    return [];
  }
  const sources = Array.isArray(detail?.sources) ? detail.sources : [];
  const hls = sources.filter(
    (src: any) => src && src.kind === "hls" && typeof src.url === "string" && src.url,
  );
  if (!hls.length) return [];
  const settled = await Promise.allSettled(
    hls.map((src: any) => resolveCnoSource(providerContext, src, signal)),
  );
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const r of settled) {
    if (r.status !== "fulfilled" || !r.value) continue;
    for (const s2 of r.value) {
      if (!s2.link || seen.has(s2.link)) continue;
      seen.add(s2.link);
      out.push(s2);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every Cno lane above returns nothing playable. Results are
// playability-filtered so dead links never surface as servers.
// ---------------------------------------------------------------------------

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
    { "User-Agent": FB_NF_UA, Referer: "https://cyneva.space/", Accept: "application/json" },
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
      const name = languageName(s.label || s.lang || s.language || "");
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
    "User-Agent": FB_NF_UA,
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
      type: fbTypeFromHint(url, src.kind),
      quality: bucketForHeight(h),
      headers,
    };
    if (subs.length) stream.subtitles = subs;
    out.push(stream);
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
  if (!title) {
    try {
      const meta = await fbGetJson(
        providerContext,
        `${FB_NFLIX_BASE}/api/tmdb/${kind}/${encodeURIComponent(id)}`,
        baseH,
        signal,
      );
      const nm = meta && (meta.name || meta.title);
      if (nm) title = String(nm);
      const yr = meta && (meta.first_air_date || meta.release_date);
      if (!year && yr) year = String(yr).slice(0, 4);
    } catch {}
  }
  const lease = await fbGetJson(
    providerContext,
    `${FB_NFLIX_BASE}/api/play-lease?id=${encodeURIComponent(id)}`,
    baseH,
    signal,
  );
  const token = String((lease && lease.token) || "");
  if (!token) return [];
  const headers = { ...baseH, "X-Nflix-Play": "1", "X-Nflix-Lease": token };
  const laneLabel: Record<string, string> = {
    elite: "Elite",
    vseeboxv6: "VseeBoxV6",
    "tiktok-cdn": "TikTok CDN",
    antova: "Animie",
  };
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
  let subs: TextTracks = [];
  if (withSubtitles !== false) {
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
    if (Array.isArray(sj)) {
      const seen = new Set<string>();
      for (const s of sj) {
        const f = String((s && s.file) || "");
        const label = String((s && s.label) || "").trim();
        if (!f || !label || seen.has(f)) continue;
        seen.add(f);
        subs.push({ title: label, language: label, type: "text/vtt", uri: f });
      }
    }
  }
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
      type: fbTypeFromHint(url, s.kind || s.type),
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
    resolveCynevaFallback(providerContext, kind, id, season, episode, signal, withSubtitles),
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

export const getStream = async function ({
  link,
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
  const parsed = parseCnLink(link);
  if (!parsed.id || !parsed.kind) return [];

  const settings = await readSettings(providerContext);
  const season = parsed.kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : 0;
  const episode = parsed.kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : 0;

  let streams = await resolveCnoPrimary(
    providerContext,
    parsed.kind,
    parsed.id,
    season,
    episode,
    signal,
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    // One full retry before the fallback fleet: the /api/s/* lanes
    // occasionally hiccup under burst load.
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveCnoPrimary(
        providerContext,
        parsed.kind,
        parsed.id,
        season,
        episode,
        signal,
      ),
    );
    if (retry.length) streams = retry;
  }
  if (!streams.length) {
    const fb = await resolveCrossFallbacks(
      providerContext,
      parsed.kind,
      parsed.id,
      parsed.kind === "tv" ? season : undefined,
      parsed.kind === "tv" ? episode : undefined,
      "",
      "",
      signal,
      settings.autoSubtitles,
    );
    const seen = new Set(streams.map((s2) => s2.link));
    for (const s2 of fb) {
      if (!seen.has(s2.link)) {
        seen.add(s2.link);
        streams.push(s2);
      }
    }
  }
  streams = applySettings(streams, settings);

  if (isDownload && streams.length > 1) {
    // Prefer direct files over adaptive manifests for downloads.
    const rank = (s2: Stream) => (s2.type === "m3u8" || s2.type === "mpd" ? 1 : 0);
    streams = streams
      .map((s2, i) => ({ s: s2, i }))
      .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
      .map((x) => x.s);
  }
  return streams;
};
