import { ProviderContext, Stream, TextTracks } from "../types";
import {
  K,
  LINK_KEY,
  PLAYER_BASE,
  PLAYER_BASE2,
  STFU_PASS,
  fetchDetails,
  parseZxLink,
  titleOf,
  yearOf,
} from "./zx";
import { aesEncryptPassphrase, decryptLink } from "./crypto";

// ZXCStream streams resolve through the site's own embedded player
// backend (vidstuck.cc, the "Main Server"; zxcstream.cc is Backup I and
// speaks the identical protocol):
//   1. POST /backend/merryxmas with obfuscated keys plus an
//      AES-encrypted `stfu` payload {id, media_type, path:<group>}
//      returns a short-lived {ts, token, sessionId} handshake.
//   2. GET /backend/servers/<group> with those params returns link
//      objects whose `link` values are AES-encrypted (v3_ = IV-prefixed
//      AES-256-CBC blob; otherwise OpenSSL passphrase format).
// Groups are probed in a fixed preference order (Orion first: direct
// MP4s; Atlas next: edge-proxied HLS; Daedalus/Andromeda: DASH
// manifests). Every returned stream is playability-probe-filtered so
// dead links never surface as servers.
//
// If every ZXCStream group fails, the cross-provider fallback fleet
// below (Cyneva API + NFlixTV lanes, both TMDB-id keyed) takes over —
// the same safety net the other providers in this repo share.

interface ZxSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<ZxSettings> {
  const fallback: ZxSettings = {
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

function applySettings(streams: Stream[], settings: ZxSettings): Stream[] {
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
// ZXCStream primary groups (vidstuck.cc /backend/merryxmas handshake)
// ---------------------------------------------------------------------------

const ZX_GROUP_LABELS: Record<string, string> = {
  orion: "Orion",
  atlas: "Atlas",
  daedalus: "Daedalus",
  andromeda: "Andromeda",
  ursa: "Ursa",
  milkyway: "Milky Way",
  aquarius: "Aquarius",
};

// Preference order matches live probing: Orion serves direct MP4s,
// Atlas edge-proxied HLS, Daedalus/Andromeda DASH; the rest are
// fallbacks that may or may not hold the title.
const ZX_GROUP_ORDER = ["orion", "atlas", "daedalus", "andromeda", "ursa", "milkyway", "aquarius"];

function zxEmbedRef(base: string, kind: string, id: string, season: number, episode: number): string {
  if (base === PLAYER_BASE2) {
    return kind === "tv"
      ? `${base}/player/tv/${id}/${season || 1}/${episode || 1}`
      : `${base}/player/movie/${id}`;
  }
  return kind === "tv"
    ? `${base}/embed/tv/${id}/${season || 1}/${episode || 1}`
    : `${base}/embed/movie/${id}`;
}

async function zxMerryxmas(
  providerContext: ProviderContext,
  base: string,
  ref: string,
  kind: string,
  id: string,
  group: string,
  season: number,
  episode: number,
  signal?: AbortSignal,
): Promise<{ ts: any; token: string; sessionId: string } | null> {
  try {
    const payload: Record<string, any> = {
      id: String(id),
      media_type: kind,
      path: group,
    };
    const body: Record<string, any> = {
      [K.id]: String(id),
      [K.type]: kind,
      [K.path]: group,
    };
    if (kind === "tv") {
      payload.season = season || 1;
      payload.episode = episode || 1;
      body[K.season] = season || 1;
      body[K.episode] = episode || 1;
    }
    body.stfu = aesEncryptPassphrase(JSON.stringify(payload), STFU_PASS);
    const res = await providerContext.axios.post(`${base}/backend/merryxmas`, body, {
      headers: {
        "User-Agent": FB_NF_UA,
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: ref,
        Origin: base,
      },
      signal,
      timeout: 15000,
      responseType: "text",
      validateStatus: () => true,
    });
    if (!res || res.status < 200 || res.status >= 300) return null;
    const j = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    if (!j || j.ts === undefined || !j.token) return null;
    return { ts: j.ts, token: String(j.token), sessionId: String(j.sessionId || "") };
  } catch (e) {
    return null;
  }
}

async function resolveZxGroup(
  providerContext: ProviderContext,
  base: string,
  group: string,
  kind: string,
  id: string,
  season: number,
  episode: number,
  title: string,
  year: string,
  date: string,
  imdb: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const ref = zxEmbedRef(base, kind, id, season, episode);
  const tok = await zxMerryxmas(providerContext, base, ref, kind, id, group, season, episode, signal);
  if (!tok) return [];
  const pairs: Array<[string, string]> = [
    [K.id, String(id)],
    [K.path, group],
    [K.type, kind],
    [K.ts, String(tok.ts)],
    [K.token, tok.token],
  ];
  if (title) pairs.push([K.title, title]);
  if (year) pairs.push([K.year, String(year)]);
  if (date) pairs.push([K.date, String(date)]);
  pairs.push(["sessionId", tok.sessionId]);
  if (kind === "tv") {
    pairs.push([K.season, String(season || 1)], [K.episode, String(episode || 1)]);
  }
  if (imdb) pairs.push([K.imdb, imdb]);
  const qs = pairs
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const j = await fbGetJson(
    providerContext,
    `${base}/backend/servers/${group}?${qs}`,
    {
      "User-Agent": FB_NF_UA,
      Accept: "application/json",
      Referer: ref,
      Origin: base,
    },
    signal,
  );
  const links = Array.isArray(j && j.links) ? j.links : [];
  if (!links.length) return [];
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const l of links) {
    if (!l || typeof l !== "object") continue;
    const raw = String(l.link || "");
    if (!raw) continue;
    let url: string;
    try {
      const dec = decryptLink(raw, LINK_KEY);
      url = dec.indexOf("/") === 0 ? `${base}${dec}` : dec;
    } catch (e) {
      continue;
    }
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const headers: Record<string, string> = { "User-Agent": FB_NF_UA };
    if (url.indexOf(`${base}/backend/servers/${group}/edge`) === 0) {
      // Atlas edge proxy serves playlists to direct clients too, but
      // keep the player Referer/Origin attached for safety.
      headers.Referer = ref;
      headers.Origin = base;
    }
    const h =
      (typeof l.resolution === "number" ? l.resolution : undefined) ||
      fbQualityHeight(l.resolution) ||
      fbHeightFromUrl(url);
    out.push({
      server: `ZXC ${ZX_GROUP_LABELS[group] || group}`,
      link: url,
      type: fbTypeFromHint(url, l.type),
      quality: bucketForHeight(h),
      headers,
    });
  }
  return out;
}

async function resolveZxPrimary(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  season: number,
  episode: number,
  title: string,
  year: string,
  date: string,
  imdb: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  // Main Server first; only fall through to the Backup I host when the
  // primary yielded nothing at all.
  for (const base of [PLAYER_BASE, PLAYER_BASE2]) {
    const settled = await Promise.allSettled(
      ZX_GROUP_ORDER.map((g) =>
        resolveZxGroup(providerContext, base, g, kind, id, season, episode, title, year, date, imdb, signal),
      ),
    );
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
    if (out.length) return out;
  }
  return [];
}

// ---------------------------------------------------------------------------
// Cross-provider fallbacks (TMDB-id keyed sister APIs). Consulted only
// when every ZXCStream lane above returns nothing playable. Results are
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
  const parsed = parseZxLink(link);
  if (!parsed.id || !parsed.kind) return [];

  const settings = await readSettings(providerContext);
  const season = parsed.kind === "tv" ? (parsed.season > 0 ? parsed.season : 1) : 0;
  const episode = parsed.kind === "tv" ? (parsed.episode > 0 ? parsed.episode : 1) : 0;

  let title = parsed.title;
  let year = parsed.year;
  let date = parsed.date;
  let imdb = parsed.imdb;
  if (!title || !imdb) {
    // Watch links normally carry title/year/date/imdb from meta.ts;
    // top up from the catalog details when they don't.
    try {
      const d = await fetchDetails(providerContext, parsed.kind, parsed.id, signal);
      if (!title) title = titleOf(d);
      if (!date) date = String(d.release_date || d.first_air_date || "");
      if (!year) year = yearOf(date);
      if (!imdb) imdb = String(d.imdb_id || "");
    } catch (e) {
      // proceed with whatever the link carried
    }
  }

  let streams = await resolveZxPrimary(
    providerContext,
    parsed.kind,
    parsed.id,
    season,
    episode,
    title,
    year,
    date,
    imdb,
    signal,
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    // The vidstuck handshake occasionally hiccups under burst load
    // (intermittent 500s / throttling); one full retry before falling
    // back to the cross-provider fleet.
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveZxPrimary(
        providerContext,
        parsed.kind,
        parsed.id,
        season,
        episode,
        title,
        year,
        date,
        imdb,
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
      title,
      year,
      signal,
      settings.autoSubtitles,
    );
    const seen = new Set(streams.map((s) => s.link));
    for (const s of fb) {
      if (!seen.has(s.link)) {
        seen.add(s.link);
        streams.push(s);
      }
    }
  }
  streams = applySettings(streams, settings);

  if (isDownload && streams.length > 1) {
    // Prefer direct files over adaptive manifests for downloads.
    const rank = (s: Stream) => (s.type === "m3u8" || s.type === "mpd" ? 1 : 0);
    streams = streams
      .map((s, i) => ({ s, i }))
      .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
      .map((x) => x.s);
  }
  return streams;
};
