import { ProviderContext, Stream } from "../types";
import { BROWSER_UA, SITE, fetchTextUrl, fetchViewPage, parsePkLink, viewLink } from "./pk";

// PornKai is an aggregator: each view page embeds one origin-tube
// player. Playback resolves that embed per host:
//   - Pornhub: mediaDefinitions (+ signed get_media completion)
//   - XVideos/XNXX: setVideoUrlHigh/Low MP4 + signed HLS master
//   - PornL/TXXX (TubeCorp): /api/videofile.php returns
//     homoglyph-obfuscated base64 file URLs for direct MP4s
// xHamster embeds fetch their config client-side and are not
// resolved (those titles yield no streams). Every returned
// stream is playability-probe-filtered.

interface PkSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<PkSettings> {
  const fallback: PkSettings = {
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

function applySettings(streams: Stream[], settings: PkSettings): Stream[] {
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
  const verdicts = await Promise.all(
    streams.slice(0, probeCount).map((s) => fbProbeOk(providerContext, s)),
  );
  return streams.filter((_, i) => i >= probeCount || verdicts[i]);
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

function pkAbs(baseUrl: string, u: string): string {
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

async function expandMaster(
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
      maxRedirects: 5,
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
        const h = rm ? parseInt(rm[2], 10) : fbHeightFromUrl(line);
        let uri = "";
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const t = lines[j].trim();
          if (t && t.indexOf("#") !== 0) {
            uri = t;
            break;
          }
        }
        if (!uri) continue;
        const url = pkAbs(masterUrl, uri);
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
      if (out.length) return sortByHeightDesc(out);
    }
  } catch (e) {
    // fall through to the master URL itself
  }
  return [{ server: label, link: masterUrl, type: "m3u8", quality: "auto", headers }];
}

interface MediaDef {
  height: number;
  format: string;
  url: string;
}

function parseMediaDefs(text: string): MediaDef[] {
  const t = unescapeSlashes(String(text || ""));
  const out: MediaDef[] = [];
  const re = /\{"group":\d+[^}]*?\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    const o = m[0];
    if (o.indexOf('"videoUrl"') === -1) continue;
    const hm = o.match(/"height":(\d+)/);
    const fm = o.match(/"format":"([^"]+)"/);
    const um = o.match(/"videoUrl":"([^"]+)"/);
    if (!um) continue;
    out.push({
      height: hm ? parseInt(hm[1], 10) || 0 : 0,
      format: fm ? fm[1] : "",
      url: um[1],
    });
  }
  return out;
}

async function resolvePornhub(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const headers: Record<string, string> = { ...UA_HEADERS, Referer: embedUrl };
  const html = await getText(providerContext, embedUrl, { ...UA_HEADERS, Referer: `${SITE}/` }, signal);
  if (!html) return [];
  let defs = parseMediaDefs(html);
  const gm = defs.find((d) => d.url.indexOf("get_media") !== -1);
  if (gm) {
    const gtext = await getText(providerContext, gm.url, headers, signal);
    if (gtext) {
      const extra = parseMediaDefs(gtext);
      if (extra.length) {
        const seen = new Set(defs.map((d) => d.url));
        for (const d of extra) {
          if (!seen.has(d.url)) defs.push(d);
        }
      }
    }
  }
  const out: Stream[] = [];
  const seen = new Set<string>();
  for (const d of defs) {
    if (!d.url || seen.has(d.url) || d.url.indexOf("get_media") !== -1) continue;
    seen.add(d.url);
    const bucket = bucketForHeight(d.height || undefined);
    const isHls = d.format.toLowerCase() === "hls" || d.url.indexOf(".m3u8") !== -1;
    out.push({
      server: isHls
        ? `Pornhub ${bucket === "auto" ? "HLS" : `${bucket}p`}`
        : `Pornhub ${bucket === "auto" ? "MP4" : `${bucket}p`} MP4`,
      link: d.url,
      type: isHls ? "m3u8" : "mp4",
      quality: bucket,
      headers: UA_HEADERS,
    });
  }
  return sortByHeightDesc(out);
}

async function resolveXv(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const label = /xnxx/i.test(embedUrl) ? "XNXX" : "XVideos";
  const headers: Record<string, string> = { ...UA_HEADERS, Referer: `${SITE}/` };
  const html = await getText(providerContext, embedUrl, headers, signal);
  if (!html) return [];
  const t = unescapeSlashes(html);
  const out: Stream[] = [];
  const seen = new Set<string>();
  const m3 = t.match(/https:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/);
  if (m3) {
    const expanded = await expandMaster(providerContext, m3[0], label, UA_HEADERS, signal);
    for (const s of expanded) {
      if (seen.has(s.link)) continue;
      seen.add(s.link);
      out.push(s);
    }
  }
  const mp4Re = /setVideoUrl(?:High|Low)\(\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = mp4Re.exec(t)) !== null) {
    const url = m[1];
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      server: `${label} MP4`,
      link: url,
      type: "mp4",
      quality: bucketForHeight(fbHeightFromUrl(url)),
      headers: UA_HEADERS,
    });
  }
  return sortByHeightDesc(out);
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
  const pad = (s: string) => s + "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const B: any = (globalThis as any).Buffer;
    if (B) return B.from(pad(s), "base64").toString("utf8");
  } catch (e) {
    // fall through
  }
  try {
    const bin = (globalThis as any).atob(pad(s));
    return decodeURIComponent(
      String(bin)
        .split("")
        .map((c: string) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join(""),
    );
  } catch (e) {
    return "";
  }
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

async function resolveTubeCorp(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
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
    const ci = html.indexOf("window.constants");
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
    // fall through
  }
  if (!videoId) {
    const vm = embedUrl.match(/\/embed\/(\d+)/);
    if (vm) videoId = vm[1];
  }
  if (!hostRoot) {
    const hm = embedUrl.match(/^https?:\/\/([^/]+)/);
    hostRoot = hm ? hm[1] : "";
  }
  if (!hostRoot || !videoId) return [];

  const label = /txxx/i.test(hostRoot) ? "TXXX" : "PornL";
  const apiUrl = `https://${hostRoot}/api/videofile.php?video_id=${encodeURIComponent(videoId)}&lifetime=8640000`;
  const text = await getText(
    providerContext,
    apiUrl,
    { ...UA_HEADERS, Referer: embedUrl },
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

async function resolveEmbed(
  providerContext: ProviderContext,
  embedUrl: string,
  signal?: AbortSignal,
): Promise<Stream[]> {
  if (/pornhub\.com\/embed\//i.test(embedUrl)) {
    return resolvePornhub(providerContext, embedUrl, signal);
  }
  if (/(xvideos|xnxx)\.com\/embedframe\//i.test(embedUrl)) {
    return resolveXv(providerContext, embedUrl, signal);
  }
  if (/(pornl|videopornl|txxx|videotxxx)/i.test(embedUrl)) {
    return resolveTubeCorp(providerContext, embedUrl, signal);
  }
  // xHamster and unknown embeds: player config is fetched
  // client-side; nothing keyless to resolve today.
  return [];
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
  const parsed = parsePkLink(link);
  if (!parsed.key) return [];

  const settings = await readSettings(providerContext);
  const view = await fetchViewPage(providerContext, parsed.key, signal).catch(() => null);
  const embedUrl = view?.embedUrl || "";
  if (!embedUrl) return [];

  let streams = await resolveEmbed(providerContext, embedUrl, signal).catch(() => [] as Stream[]);
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    const retry = await fbFilterPlayable(
      providerContext,
      await resolveEmbed(providerContext, embedUrl, signal).catch(() => [] as Stream[]),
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
};
