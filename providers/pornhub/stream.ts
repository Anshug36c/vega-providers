import { ProviderContext, Stream } from "../types";
import { BROWSER_UA, SITE, fetchTextUrl, parsePhLink, viewUrl } from "./ph";

// Playback: the video page carries mediaDefinitions inline.
// Per-height HLS entries are used directly; the signed
// get_media endpoint completes any missing heights. Every
// returned stream is playability-probe-filtered with one retry.

import { BROWSER_UA, SITE, fetchTextUrl, parsePhLink, viewUrl } from "./ph";

interface PhSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<PhSettings> {
  const fallback: PhSettings = {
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

function applySettings(streams: Stream[], settings: PhSettings): Stream[] {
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
      headers: headers,
    });
  }
  return sortByHeightDesc(out);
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
  const parsed = parsePhLink(link);
  if (!parsed.vkey) return [];

  const settings = await readSettings(providerContext);
  const pageUrl = viewUrl(parsed.vkey);

  let streams = await resolvePornhub(providerContext, pageUrl, signal).catch(
    () => [] as Stream[],
  );
  streams = await fbFilterPlayable(providerContext, streams);
  if (!streams.length) {
    const retry = await fbFilterPlayable(
      providerContext,
      await resolvePornhub(providerContext, pageUrl, signal).catch(() => [] as Stream[]),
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
