import { ProviderContext, Stream, TextTracks } from "../types";
import { API, fetchTitle, getPassCookie, parseTgLink, passHeaders } from "./tg";

// TungTube streams are torrent-backed: GET /api/streams/<kind>/<id>
// (pass-cookie gated) lists torrents, and POST /api/play races them
// server-side, returning a ready file on v.tung.download. That file
// is served keyless both directly and through the site's HLS remux
// (/h/<vtok>/<file_id>/0.000/index.m3u8), so every played candidate
// is offered as an HLS stream first (container-safe fMP4 segments),
// then as the direct file. When no TungTube candidate plays, the
// cross-provider fallback fleet below takes over — the same safety
// net the other providers in this repo share. Every returned stream
// is playability-probe-filtered so dead links never surface.

interface TgSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<TgSettings> {
  const fallback: TgSettings = {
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

function applySettings(streams: Stream[], settings: TgSettings): Stream[] {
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
    // Transient manifest warmup (TungTube's on-demand HLS remux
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
// TungTube primary: /api/streams lookup + POST /api/play race.
// Both endpoints need the tt_bp pass cookie (see tg.ts); a 403 with
// "x-tt-pass: renew" triggers one pass renewal + retry, mirroring
// the site's own fetch wrapper in pwa.js.
// ---------------------------------------------------------------------------

function tgRand(): string {
  return String(10000 + Math.floor(Math.random() * 89999));
}

function subLangFromName(name: string): string {
  const toks = String(name || "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  for (const t of toks) {
    if (LANG_NAMES[t]) return LANG_NAMES[t];
  }
  return "Unknown";
}

async function tgApiGetJson(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<any | null> {
  let cookie = await getPassCookie(providerContext, false, signal);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await providerContext.axios.get(url, {
        headers: passHeaders(providerContext, cookie),
        signal,
        timeout: 12000,
        responseType: "text",
        validateStatus: () => true,
      });
      if (
        res.status === 403 &&
        String((res as any).headers?.["x-tt-pass"] || "") === "renew" &&
        attempt === 0
      ) {
        cookie = await getPassCookie(providerContext, true, signal);
        continue;
      }
      if (!res || res.status < 200 || res.status >= 300) return null;
      const data = res.data;
      return typeof data === "string" ? JSON.parse(data) : data || null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

async function tgApiPostJson(
  providerContext: ProviderContext,
  url: string,
  body: any,
  signal?: AbortSignal,
): Promise<any | null> {
  let cookie = await getPassCookie(providerContext, false, signal);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await providerContext.axios.post(url, body, {
        headers: {
          ...passHeaders(providerContext, cookie),
          "Content-Type": "application/json",
        },
        signal,
        timeout: 12000,
        responseType: "text",
        validateStatus: () => true,
      });
      if (
        res.status === 403 &&
        String((res as any).headers?.["x-tt-pass"] || "") === "renew" &&
        attempt === 0
      ) {
        cookie = await getPassCookie(providerContext, true, signal);
        continue;
      }
      if (!res || res.status < 200 || res.status >= 300) return null;
      const data = res.data;
      return typeof data === "string" ? JSON.parse(data) : data || null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

async function resolveTungPrimary(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const qs =
    kind === "tv"
      ? `?season=${season || 1}&episode=${episode || 1}&hevc=1`
      : `?hevc=1`;
  const j = await tgApiGetJson(
    providerContext,
    `${API}/streams/${kind}/${id}${qs}`,
    signal,
  );
  const items: any[] = Array.isArray(j?.items) ? j.items : [];
  if (!items.length) return [];

  const ready = (it: any) => it.cached === true && it.browser === true;
  const ranked = items
    .filter((it: any) => it && it.info_hash && it.magnet)
    .sort((a: any, b: any) => {
      const ea = a.exact === true ? 1 : 0;
      const eb = b.exact === true ? 1 : 0;
      if (ea !== eb) return eb - ea;
      const ra = ready(a) ? 1 : 0;
      const rb = ready(b) ? 1 : 0;
      if (ra !== rb) return rb - ra;
      const ha = fbQualityHeight(String(a.quality || "")) || 0;
      const hb = fbQualityHeight(String(b.quality || "")) || 0;
      if (ha !== hb) return hb - ha;
      return (Number(b.seeders) || 0) - (Number(a.seeders) || 0);
    })
    .filter((it: any, i: number, arr: any[]) => arr.findIndex((x: any) => x.info_hash === it.info_hash) === i)
    .slice(0, 5);
  if (!ranked.length) return [];

  // Title detail (IMDb id for the subtitle catalog) is independent of
  // the play race — start it now, await it after.
  const detailPromise =
    withSubtitles !== false
      ? fetchTitle(providerContext, kind as "movie" | "tv", id, signal).catch(() => null)
      : Promise.resolve(null);

  // Soft deadline: /play races can hang to the full axios timeout
  // (torrent warmup); proceed with whatever answered within 12s.
  // Healthy plays answer in ~2-7s; a cut race is retried once by
  // getStream, by when the warmup has usually completed.
  const settled: Array<PromiseFulfilledResult<any> | PromiseRejectedResult | undefined> =
    ranked.map(() => undefined);
  const tracked = ranked.map((it: any, i: number) =>
    tgApiPostJson(providerContext, `${API}/play`, {
      info_hash: String(it.info_hash),
      magnet: String(it.magnet),
      season: kind === "tv" ? season || 1 : 0,
      episode: kind === "tv" ? episode || 1 : 0,
      label: String(it.title || ""),
      direct: true,
      tmdb: Number(id),
      media: kind,
      hevc: 1,
    }, signal)
      .then((v) => {
        settled[i] = { status: "fulfilled", value: v };
      })
      .catch((reason) => {
        settled[i] = { status: "rejected", reason };
      }),
  );
  await Promise.race([Promise.all(tracked), new Promise((r) => setTimeout(r, 12000))]);

  const headers: Record<string, string> = { "User-Agent": FB_NF_UA };
  const streams: Stream[] = [];
  const seen = new Set<string>();
  const seenFiles = new Set<string>();
  const subs: TextTracks = [];
  const subSeen = new Set<string>();
  let firstFile = "";
  let firstTorrent = 0;
  let firstUrl = "";

  ranked.forEach((it: any, idx: number) => {
    const r = settled[idx];
    if (!r || r.status !== "fulfilled" || !r.value) return;
    const res: any = r.value;
    const url = String(res.url || "");
    if (res.state !== "ready" || !url || seen.has(url)) return;
    const file = String(
      res.file || decodeURIComponent(url.split(/[?#]/)[0].split("/").pop() || ""),
    );
    // The play race often returns the same underlying file for
    // several magnets (each with a fresh v-token); offer it once.
    const fkey = file.toLowerCase();
    if (fkey && seenFiles.has(fkey)) return;
    if (fkey) seenFiles.add(fkey);
    const h =
      fbQualityHeight(String(it.quality || "")) ||
      fbHeightFromUrl(file) ||
      fbQualityHeight(file);
    const bucket = bucketForHeight(h);
    const qLabel = String(it.quality || "").trim() || (bucket === "auto" ? "HD" : `${bucket}p`);

    const vm = url.match(/\/v\/([^/]+)\//);
    const om = url.match(/^https?:\/\/[^/]+/);
    const vtok = vm ? vm[1] : "";
    const origin = om ? om[0] : "";
    const fileId = Number(res.file_id) || 0;
    const directType = fbTypeFromHint(url, res.mime);
    const hlsStream: Stream | null =
      vtok && origin
        ? {
            server: `TungTube ${qLabel}`,
            link: `${origin}/h/${vtok}/${fileId}/0.000/index.m3u8?n=1-${tgRand()}`,
            type: "m3u8",
            quality: bucket,
            headers,
          }
        : null;
    const directStream: Stream = {
      server: `TungTube ${qLabel} Direct`,
      link: url,
      type: directType,
      quality: bucket,
      headers,
    };
    // MP4 direct files are universally safe and skip the remux
    // warmup; anything else leads with HLS so the player never has
    // to sniff an MKV/WebM container itself.
    const ordered =
      directType === "mp4" && hlsStream
        ? [directStream, hlsStream]
        : hlsStream
          ? [hlsStream, directStream]
          : [directStream];
    for (const st of ordered) {
      if (seen.has(st.link)) continue;
      seen.add(st.link);
      streams.push(st);
    }

    if (!firstFile) {
      firstFile = file;
      firstTorrent = Number(res.torrent_id) || 0;
      firstUrl = url;
    }

    if (Array.isArray(res.subtitles)) {
      for (const s of res.subtitles) {
        const sid = s && (s.id !== undefined ? s.id : "");
        if (sid === "" || !firstTorrent) continue;
        const uri = `${API}/subtitle/${firstTorrent}/${sid}`;
        if (subSeen.has(uri)) continue;
        subSeen.add(uri);
        const name = String((s && s.name) || "");
        const lang = subLangFromName(name);
        subs.push({
          title: lang !== "Unknown" ? lang : name || "Subtitle",
          language: lang,
          type: "text/vtt",
          uri,
        });
      }
    }
  });

  if (!streams.length) return [];

  // Named subtitle catalog (/api/subs/search, keyed by IMDb id),
  // merged in when the caller wants subtitles. Best-effort only.
  if (withSubtitles !== false) {
    try {
      const detail = await detailPromise;
      const imdb = String(detail?.imdb_id || detail?.imdbId || "");
      if (imdb && firstFile) {
        const sp: Array<[string, string]> = [
          ["imdb", imdb],
          ["season", String(kind === "tv" ? season || 1 : 0)],
          ["episode", String(kind === "tv" ? episode || 1 : 0)],
          ["release", firstFile],
        ];
        const sq = sp.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
        const sl = await tgApiGetJson(providerContext, `${API}/subs/search?${sq}`, signal);
        if (Array.isArray(sl)) {
          const langSeen = new Set<string>(subs.map((x) => x.language));
          for (const s of sl) {
            const lang = String((s && s.lang) || "").trim();
            const sid = s && s.id !== undefined ? String(s.id) : "";
            if (!sid || !lang || langSeen.has(lang)) continue;
            langSeen.add(lang);
            subs.push({
              title: lang,
              language: lang,
              type: "text/vtt",
              uri: `${API}/subs/get/${sid}`,
            });
            if (subs.length >= 12) break;
          }
        }
      }
    } catch (e) {
      // play-response subtitles still apply
    }
  }

  if (subs.length) {
    const named = subs.filter((x) => x.language !== "Unknown");
    const finalSubs = named.length ? named : subs;
    for (const s of streams) s.subtitles = finalSubs;
  }
  return streams;
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every TungTube candidate above returns nothing playable. Results are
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
  const parsed = parseTgLink(link);
  if (!parsed.id || !parsed.kind) return [];

  const settings = await readSettings(providerContext);
  const season = parsed.kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : 0;
  const episode = parsed.kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : 0;

  let streams = await resolveTungPrimary(
    providerContext,
    parsed.kind,
    parsed.id,
    season,
    episode,
    signal,
    settings.autoSubtitles,
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    // One full retry before the fallback fleet: /api/play races can
    // occasionally return nothing ready under burst load.
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveTungPrimary(
        providerContext,
        parsed.kind,
        parsed.id,
        season,
        episode,
        signal,
        settings.autoSubtitles,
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
  streams = await fbValidateSubtitles(providerContext, streams, signal);
  return streams;
}
