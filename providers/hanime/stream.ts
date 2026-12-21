import { ProviderContext, Stream, TextTracks } from "../types";
import {
  SITE,
  absUrl,
  extractPropsFromHtml,
  fetchSeriesProps,
  fetchVideoProps,
  parseHmLink,
} from "./hm";

// Hanime.moe playback: video pages carry Vimbed iframe sources
// whose embed-page props expose a keyless HLS master playlist
// (video.stream_url) plus VTT subtitle tracks; masters expand to
// per-quality variants here. When nothing plays, the series title
// is mapped to a TMDB id by exact-match search and the shared
// cross-provider fallback fleet below takes over. Every returned
// stream is playability-probe-filtered so dead links never surface.

interface HmSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<HmSettings> {
  const fallback: HmSettings = {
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

function applySettings(streams: Stream[], settings: HmSettings): Stream[] {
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
    // Transient manifest warmup (on-demand HLS remuxes
    // 503s while a torrent indexes): "not ready yet", not dead.
    if (status === 503 && s.type === "m3u8") return true;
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

// ---------------------------------------------------------------------------
// Hanime primary: resolve Vimbed embed sources to HLS variants.
// ---------------------------------------------------------------------------

async function hmFetchEmbedProps(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<any> {
  try {
    const res = await providerContext.axios.get(embedUrl, {
      headers: {
        "User-Agent": FB_NF_UA,
        Referer: `${SITE}/`,
        Accept: "text/html,application/xhtml+xml,*/*",
      },
      signal,
      timeout: 20000,
      responseType: "text",
      validateStatus: () => true,
    });
    const html = typeof res?.data === "string" ? res.data : "";
    if (!html) return {};
    return extractPropsFromHtml(providerContext, html);
  } catch (e) {
    return {};
  }
}

function hmAbs(baseUrl: string, u: string): string {
  const t = String(u || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  if (t.indexOf("/") === 0) {
    const om = baseUrl.match(/^https?:\/\/[^/]+/);
    return om ? `${om[0]}${t}` : t;
  }
  const cut = baseUrl.lastIndexOf("/");
  return cut >= 0 ? `${baseUrl.slice(0, cut + 1)}${t}` : t;
}

async function hmExpandMaster(
  providerContext: ProviderContext,
  masterUrl: string,
  label: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Stream[]> {
  try {
    const res = await providerContext.axios.get(masterUrl, {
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
        const url = hmAbs(masterUrl, uri);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        const bucket = bucketForHeight(h);
        out.push({
          server: `${label} ${bucket === "auto" ? "Auto" : `${bucket}p`}`,
          link: url,
          type: "m3u8",
          quality: bucket,
          headers,
        });
      }
      if (out.length) {
        // Best resolution first (applySettings can still promote
        // the user's preferred bucket).
        return out.sort(
          (a, b) => (parseInt(String(b.quality || "0"), 10) || 0) - (parseInt(String(a.quality || "0"), 10) || 0),
        );
      }
    }
  } catch (e) {
    // fall through to the master URL itself
  }
  return [{ server: label, link: masterUrl, type: "m3u8", quality: "auto", headers }];
}

async function resolveHanimePrimary(
  providerContext: ProviderContext,
  videoProps: any,
  _videoSlug: string,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const sources: any[] = Array.isArray(videoProps?.video?.sources) ? videoProps.video.sources : [];
  if (!sources.length) return [];
  const picked = sources.slice(0, 4);
  // Resolve sources concurrently: embed sources walk props ->
  // master-expansion, which used to run strictly sequentially
  // (up to 4 sources x 2 serial fetches). Merge in source order.
  const perSource: Array<Stream[] | undefined> = picked.map(() => undefined);
  const tracked = picked.map(async (src: any, i: number) => {
    const acc: Stream[] = [];
    try {
      if (!src || typeof src !== "object") return;
      const rawUrl = String(src.url || "");
      if (!rawUrl) return;
      const url = absUrl(rawUrl);
      const label = String(src.label || "Hanime").trim() || "Hanime";
      const stype = String(src.type || "").toLowerCase();
      const isEmbed =
        stype === "iframe" || /vimbed/i.test(url) || /\/e\/[A-Za-z0-9_\-]+$/.test(url);
      if (isEmbed) {
        const emb = await hmFetchEmbedProps(providerContext, url, signal);
        const ev = emb?.video || {};
        const master = absUrl(String(ev.stream_url || ""));
        if (!master) return;
        const headers: Record<string, string> = { "User-Agent": FB_NF_UA, Referer: url };
        const expanded = await hmExpandMaster(providerContext, master, label, headers, signal);
        const subs: TextTracks = [];
        if (withSubtitles !== false && Array.isArray(ev.subtitles)) {
          for (const s of ev.subtitles) {
            const surl = absUrl(String((s && s.url) || ""));
            if (!surl) continue;
            const name = String((s && s.label) || "").trim() || "Subtitle";
            subs.push({ title: name, language: name, type: "text/vtt", uri: surl });
          }
        }
        for (const s2 of expanded) {
          if (!s2.link) continue;
          if (subs.length) s2.subtitles = subs;
          acc.push(s2);
        }
      } else {
        const h = fbQualityHeight(src.quality) || fbHeightFromUrl(url);
        acc.push({
          server: label,
          link: url,
          type: fbTypeFromHint(url, stype === "hls" ? "hls" : src.quality),
          quality: bucketForHeight(h),
          headers: { "User-Agent": FB_NF_UA, Referer: `${SITE}/` },
        });
      }
    } catch (e) {
      // one bad source must not sink the rest
    }
    perSource[i] = acc;
  });
  // Soft deadline: a hung embed (props/master at 15-20s timeouts)
  // must not hold the call hostage; getStream retries once, then
  // falls back to the search fleet.
  await Promise.race([Promise.all(tracked), new Promise((r) => setTimeout(r, 15000))]);
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const acc of perSource) {
    if (!acc) continue;
    for (const s2 of acc) {
      if (!s2.link || seen.has(s2.link)) continue;
      seen.add(s2.link);
      out.push(s2);
    }
  }
  return out;
}

function hmNormTitle(t: string): string {
  return String(t || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// No TMDB id rides along on hanime.moe, so the fleet fallback maps
// the series title via exact-match TMDB search first.
async function resolveSearchFallback(
  providerContext: ProviderContext,
  videoProps: any,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const s = videoProps?.series || {};
  const v = videoProps?.video || {};
  const seriesTitle = String(s.title || v.title || "").trim();
  if (!seriesTitle) return [];
  const j = await fbGetJson(
    providerContext,
    `${FB_NFLIX_BASE}/api/tmdb/search/multi?query=${encodeURIComponent(seriesTitle)}`,
    { "User-Agent": FB_NF_UA, Accept: "application/json", Referer: `${FB_NFLIX_BASE}/` },
    signal,
  );
  const results: any[] = Array.isArray(j?.results) ? j.results : [];
  const want = hmNormTitle(seriesTitle);
  const pick = results.find((r: any) => {
    if (!r || !r.id) return false;
    const cands = [r.title, r.name, r.original_title, r.original_name].map((x) =>
      hmNormTitle(String(x || "")),
    );
    return cands.some((c) => c && (c === want || c.indexOf(want) === 0 || want.indexOf(c) === 0));
  });
  if (!pick) return [];
  const kind = String(pick.media_type || "") === "movie" ? "movie" : "tv";
  const epNum = Number(v.number) || 1;
  return resolveCrossFallbacks(
    providerContext,
    kind,
    String(pick.id),
    kind === "tv" ? 1 : undefined,
    kind === "tv" ? epNum : undefined,
    seriesTitle,
    String(s.year || "").slice(0, 4),
    signal,
    withSubtitles,
  );
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every Hanime candidate above returns nothing playable. Results are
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
  const parsed = parseHmLink(link);
  if (!parsed.slug) return [];

  const settings = await readSettings(providerContext);

  let slug = parsed.slug;
  let videoProps: any = null;
  try {
    if (parsed.kind === "series") {
      const sp = await fetchSeriesProps(providerContext, slug, signal).catch(() => null);
      const vids: any[] = Array.isArray(sp?.videos) ? sp.videos : [];
      const first = vids.find((x: any) => x && x.slug);
      if (!first) return [];
      slug = String(first.slug);
    }
    videoProps = await fetchVideoProps(providerContext, slug, signal).catch(() => null);
  } catch (e) {
    videoProps = null;
  }
  if (!videoProps?.video) return [];

  let streams = await resolveHanimePrimary(
    providerContext,
    videoProps,
    slug,
    signal,
    settings.autoSubtitles,
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    // One full retry before the fallback fleet: embed pages and
    // /api/s/*-style lanes occasionally hiccup under burst load.
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveHanimePrimary(
        providerContext,
        videoProps,
        slug,
        signal,
        settings.autoSubtitles,
      ),
    );
    if (retry.length) streams = retry;
  }
  if (!streams.length) {
    const fb = await resolveSearchFallback(
      providerContext,
      videoProps,
      signal,
      settings.autoSubtitles,
    ).catch(() => [] as Stream[]);
    const seen = new Set(streams.map((s2) => s2.link));
    for (const s2 of fb) {
      if (!s2.link || seen.has(s2.link)) continue;
      seen.add(s2.link);
      streams.push(s2);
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
  streams = await fbValidateSubtitles(providerContext, streams, signal);
  return streams;
}
