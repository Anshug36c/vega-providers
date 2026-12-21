import { ProviderContext, Stream } from "../types";
import { BROWSER_UA, SITE, fetchTextUrl, fetchViewPage, parsePkLink, viewLink } from "./pk";

// Playback (TubeCorp stack): the embed page's
// window.constants gives host + video id; /api/videofile.php
// returns homoglyph-obfuscated base64 file URLs for direct
// MP4s, decoded below. Every returned stream is
// playability-probe-filtered with one retry.

import { BROWSER_UA, LABEL, SITE, fetchTextUrl, parseTcLink } from "./tc";

interface TcSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<TcSettings> {
  const fallback: TcSettings = {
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

function applySettings(streams: Stream[], settings: TcSettings): Stream[] {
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

function streamKind(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.indexOf(".mpd") !== -1 || u.indexOf("manifest.mpd") !== -1) return "mpd";
  if (u.indexOf(".m3u8") !== -1 || u.indexOf("/hls") !== -1 || u.indexOf("playlist") !== -1)
    return "m3u8";
  if (u.indexOf(".mkv") !== -1) return "mkv";
  if (u.indexOf(".webm") !== -1) return "webm";
  return "mp4";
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

// ---------------------------------------------------------------------------
// Probe helpers (same playability filtering as the other providers)
// ---------------------------------------------------------------------------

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
    if (
      status === 403 &&
      /just a moment|challenge-platform|cdn-cgi\/challenge/i.test(earlyBody)
    ) {
      return true;
    }
    // Transient manifest warmup: "not ready yet", not dead.
    if (status === 503 && s.type === "m3u8") return true;
    if (!(status >= 200 && status < 400)) return false;

    const body = typeof res.data === "string" ? res.data : "";
    const ct = String((res.headers && res.headers["content-type"]) || "").toLowerCase();
    const trimmed = body.replace(/^\s+/, "");
    if (/^<!doctype|^\s*<html/i.test(body)) return false;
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
    if (s.type === "m3u8") return false;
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
// Embed resolvers
// ---------------------------------------------------------------------------

const UA_HEADERS: Record<string, string> = { "User-Agent": BROWSER_UA };

async function getText(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  try {
    return await fetchTextUrl(providerContext, url, headers, signal);
  } catch (e) {
    return "";
  }
}

function unescapeSlashes(s: string): string {
  return String(s || "").replace(/\\\//g, "/");
}

function sortByHeightDesc(streams: Stream[]): Stream[] {
  return streams.sort(
    (a, b) =>
      (parseInt(String(b.quality || "0"), 10) || 0) - (parseInt(String(a.quality || "0"), 10) || 0),
  );
}

// TubeCorp (PornL/TXXX) obfuscates file URLs as base64 with
// Cyrillic lookalike characters substituted for Latin ones
// (plus "~" padding). Undo both, base64-decode each
// comma-separated part, then reassemble path?query.
const HOMOGLYPHS: Record<string, string> = {
  "А": "A", "В": "B", "Е": "E", "З": "3", "К": "K", "М": "M",
  "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "Х": "X",
  "І": "I", "Ј": "J", "Ѕ": "S", "а": "a", "е": "e", "о": "o",
  "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j",
  "ѕ": "s", "һ": "h", "к": "k", "м": "m", "н": "h", "т": "t",
};

function b64decode(s: string): string {
  // Pure-JS base64 (ASCII output) — no Buffer/atob dependency,
  // so it behaves identically in every JS runtime.
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = String(s || "").replace(/[^A-Za-z0-9+/=]/g, "");
  let out = "";
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "=") break;
    const v = B64.indexOf(ch);
    if (v === -1) continue;
    acc = (acc << 6) | v;
    nbits += 6;
    if (nbits >= 8) {
      nbits -= 8;
      out += String.fromCharCode((acc >> nbits) & 0xff);
    }
  }
  return out;
}
function decodeTubeCorpUrl(obfuscated: string): string {
  let s = String(obfuscated || "");
  for (const k of Object.keys(HOMOGLYPHS)) s = s.split(k).join(HOMOGLYPHS[k]);
  s = s.replace(/~/g, "=");
  const parts = s
    .split(",")
    .map((p) => b64decode(p.trim()))
    .filter((p) => p.length > 0);
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0];
  const head = parts[0].endsWith("/") ? parts[0] : parts[0] + "/";
  return head + "?" + parts.slice(1).join("&");
}

async function tubeCorpFiles(
  providerContext: ProviderContext,
  hostRoot: string,
  videoId: string,
  referer: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const label = LABEL;
  const apiUrl = `https://${hostRoot}/api/videofile.php?video_id=${encodeURIComponent(videoId)}&lifetime=8640000`;
  const text = await getText(
    providerContext,
    apiUrl,
    { ...UA_HEADERS, Referer: referer },
    signal,
  );
  if (!text) return [];
  let entries: any[];
  try {
    entries = JSON.parse(text);
  } catch (e) {
    return [];
  }
  if (!Array.isArray(entries)) return [];

  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const decoded = decodeTubeCorpUrl(String(e?.video_url || ""));
    if (!decoded) continue;
    const link = `https://${hostRoot}${decoded.startsWith("/") ? "" : "/"}${decoded}`;
    if (seen.has(link)) continue;
    seen.add(link);
    const format = String(e.format || "");
    let h: number | undefined;
    const bm = decoded.match(/[?&]br=(\d+)/);
    if (bm) {
      const br = parseInt(bm[1], 10);
      if (br >= 2500) h = 1080;
      else if (br >= 1200) h = 720;
      else if (br >= 700) h = 480;
      else if (br > 0) h = 360;
    }
    if (!h) {
      const fl = format.toLowerCase();
      if (fl.indexOf("hq") !== -1) h = 720;
      else if (fl.indexOf("sd") !== -1) h = 480;
      else h = fbHeightFromUrl(link);
    }
    const fmtName = format.replace(/^\./, "").replace(/\.mp4$/i, "").toUpperCase() || "MP4";
    out.push({
      server: `${label} ${fmtName}`,
      link,
      type: fbTypeFromHint(link, format),
      quality: bucketForHeight(h),
      headers: UA_HEADERS,
    });
  }
  return sortByHeightDesc(out);
}

async function resolveTubeCorp(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  // Direct attempt first: host + id are known from the embed URL,
  // so no embed-page scrape is needed on the happy path.
  const hm = embedUrl.match(/^https?:\/\/([^/]+)/);
  const vm = embedUrl.match(/\/embed\/(\d+)/);
  if (hm && vm) {
    const direct = await tubeCorpFiles(
      providerContext,
      hm[1],
      vm[1],
      embedUrl,
      signal,
    ).catch(() => [] as Stream[]);
    if (direct.length) return direct;
  }

  // Fallback: scrape embed page window.constants for host + id.
  const html = await getText(
    providerContext,
    embedUrl,
    { ...UA_HEADERS, Referer: `${SITE}/` },
    signal,
  );
  if (!html) return [];
  let hostRoot = "";
  let videoId = "";
  try {
    let ci = html.indexOf("window.constants =");
    if (ci === -1) ci = html.indexOf("window.constants");
    if (ci >= 0) {
      const start = html.indexOf("{", ci);
      const end = html.indexOf("};", start);
      if (start >= 0 && end > start) {
        const constants = JSON.parse(html.slice(start, end + 1));
        hostRoot = String(constants.host_root || "");
        videoId = String(constants.query?.video_id || "");
      }
    }
  } catch (e) {
    // fall through to URL-derived host/id
  }
  if (!videoId && vm) videoId = vm[1];
  if (!hostRoot && hm) hostRoot = hm[1];
  if (!hostRoot || !videoId) return [];
  return tubeCorpFiles(providerContext, hostRoot, videoId, embedUrl, signal);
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
  const parsed = parseTcLink(link);
  if (!parsed.id) return [];

  const settings = await readSettings(providerContext);
  const embedUrl = `${SITE}/embed/${parsed.id}/`;

  let streams = await resolveTubeCorp(providerContext, embedUrl, signal).catch(
    () => [] as Stream[],
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveTubeCorp(providerContext, embedUrl, signal).catch(() => [] as Stream[]),
    );
    if (retry.length) streams = retry;
  }
  streams = applySettings(streams, settings);

  if (isDownload && streams.length > 1) {
    const rank = (s2: Stream) => (s2.type === "m3u8" || s2.type === "mpd" ? 1 : 0);
    streams = streams
      .map((s2, i) => ({ s: s2, i }))
      .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
      .map((x) => x.s);
  }
  return streams;
}
