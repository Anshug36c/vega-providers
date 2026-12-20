// Shared Internet Archive helpers for the Vega provider.
//
// Everything here uses only what the Vega sandbox injects through
// `providerContext` (axios + commonHeaders + kvStore). No Node built-ins,
// no fetch, no third-party imports — see AGENTS.md in the template root.
//
// API reference (Internet Archive):
//   Search:   GET https://archive.org/advancedsearch.php?q=...&fl[]=...&output=json
//   Metadata: GET https://archive.org/metadata/<identifier>
//   Files:    GET https://archive.org/download/<identifier>/<filename>
//   Thumb:    GET https://archive.org/services/img/<identifier>
import { ProviderContext, TextTracks } from "../types";

export const IA_BASE = "https://archive.org";

export interface IaFile {
  name?: string;
  format?: string;
  source?: string;
  height?: string | number;
  width?: string | number;
  size?: string | number;
  length?: string | number;
  [key: string]: any;
}

export interface IaMetadata {
  metadata: Record<string, any>;
  files: IaFile[];
  [key: string]: any;
}

export interface IaSearchDoc {
  identifier?: string;
  title?: string;
  year?: string | number;
  mediatype?: string;
  downloads?: number;
  [key: string]: any;
}

export type IaFileKind = "mp4" | "webm" | "m3u8";

const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isValidIdentifier(id: string): boolean {
  return IDENTIFIER_RE.test(id) && id.indexOf("..") === -1;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    return s;
  }
}

/** Strip query/hash, then return the identifier from any link shape we emit or accept. */
export function parseIdentifier(link: string): string {
  if (!link) return "";
  let s = safeDecode(String(link).trim());
  s = s.split(/[?#]/)[0];

  const markers = ["details", "download", "metadata", "embed", "stream"];
  const parts = s.split("/").filter((p) => p.length > 0);

  for (let i = 0; i < parts.length; i++) {
    if (markers.indexOf(parts[i].toLowerCase()) !== -1 && parts[i + 1]) {
      return isValidIdentifier(parts[i + 1]) ? parts[i + 1] : "";
    }
  }

  // Bare identifier ("Sintel") or bare path ending in the identifier.
  const last = parts.length ? parts[parts.length - 1] : s;
  // Drop host-looking segments for scheme-less URLs isn't needed: our links
  // are always full archive.org URLs or a bare identifier.
  return isValidIdentifier(last) ? last : "";
}

export interface IaLink {
  identifier: string;
  filename?: string;
}

/** Parse links we generate for episodes: https://archive.org/download/<id>/<file> */
export function parseIaLink(link: string): IaLink {
  if (!link) return { identifier: "" };
  const s = safeDecode(String(link).trim()).split(/[?#]/)[0];
  const m = s.match(/\/download\/([^/]+)\/(.+)$/);
  if (m && isValidIdentifier(m[1])) {
    return { identifier: m[1], filename: m[2] };
  }
  return { identifier: parseIdentifier(link) };
}

export function thumbUrl(identifier: string): string {
  return `${IA_BASE}/services/img/${encodeURIComponent(identifier)}`;
}

export function detailsUrl(identifier: string): string {
  return `${IA_BASE}/details/${encodeURIComponent(identifier)}`;
}

export function downloadUrl(identifier: string, filename: string): string {
  const path = filename
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `${IA_BASE}/download/${encodeURIComponent(identifier)}/${path}`;
}

/** IA metadata fields are occasionally arrays instead of plain strings. */
export function toText(v: any): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join("; ");
  return String(v);
}

/** Strip HTML tags/entities from IA descriptions and collapse whitespace. */
export function cleanText(input: string): string {
  if (!input) return "";
  let s = String(input);
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n");
  s = s.replace(/<[^>]*>/g, " ");
  s = s.replace(/&#(\d+);/g, (_m, code) => {
    const n = parseInt(code, 10);
    return isNaN(n) ? " " : String.fromCharCode(n);
  });
  s = s.replace(/&nbsp;/gi, " ");
  s = s.replace(/&quot;/gi, '"');
  s = s.replace(/&apos;|&#0*39;/gi, "'");
  s = s.replace(/&lt;/gi, "<");
  s = s.replace(/&gt;/gi, ">");
  s = s.replace(/&amp;/gi, "&");
  s = s.replace(/[ \t]+/g, " ");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

export function extOf(name: string): string {
  const clean = (name || "").split(/[?#]/)[0].toLowerCase();
  const idx = clean.lastIndexOf(".");
  return idx === -1 ? "" : clean.slice(idx + 1);
}

export function playableKind(file: IaFile): IaFileKind | null {
  const ext = extOf(file.name || "");
  if (ext === "mp4" || ext === "webm" || ext === "m3u8") return ext;
  return null;
}

export function inferHeight(file: IaFile): number | undefined {
  const h = parseInt(String((file as any).height || ""), 10);
  if (!isNaN(h) && h > 0) return h;
  const name = file.name || "";
  let m = name.match(/(\d{3,4})\s*p(?=[^a-zA-Z0-9]|$)/i);
  if (m) return parseInt(m[1], 10);
  m = name.match(/[._-](2160|1440|1080|720|576|480|360|240)(?=[._-]|$)/);
  if (m) return parseInt(m[1], 10);
  return undefined;
}

/** Map a pixel height to the nearest standard quality bucket used in settings. */
export function bucketForHeight(h: number | undefined): string {
  if (!h) return "auto";
  if (h >= 1600) return "2160";
  if (h >= 900) return "1080";
  if (h >= 600) return "720";
  if (h >= 400) return "480";
  if (h >= 300) return "360";
  return "240";
}

/**
 * Preference score for choosing between derivative encodes of the same video.
 * Higher is better. IA items usually carry several encodes of one movie:
 * an original, a web-ready h.264 MP4, a tiny "_512kb" MP4 and legacy
 * device encodes (iPod/PSP/PS3...). We want the web-ready h.264 one.
 */
export function fileScore(file: IaFile): number {
  const name = (file.name || "").toLowerCase();
  const format = (file.format || "").toLowerCase();
  let score = 0;
  if (format.indexOf("h.264") !== -1) score += 4;
  else if (format.indexOf("mpeg4") !== -1 || format.indexOf("mp4") !== -1) score += 2;
  if (file.source === "derivative") score += 1;
  if (name.indexOf("_512kb") !== -1) score -= 4;
  if (/(^|[._-])(ipod|iphone|psp|ps3)([._-]|$)/.test(name)) score -= 3;
  const size = parseInt(String(file.size || ""), 10);
  if (!isNaN(size) && size > 3 * 1024 * 1024 * 1024) score -= 1;
  return score;
}

/**
 * Deduplicate the many encodes of one IA item down to one file per height
 * (plus every m3u8, which is an adaptive playlist, not a single encode).
 * Result is sorted best-height first, m3u8s last.
 */
export function dedupePlayableFiles(files: IaFile[]): IaFile[] {
  const byHeight: Record<string, IaFile> = {};
  const m3u8s: IaFile[] = [];

  for (const f of files || []) {
    const kind = playableKind(f);
    if (!kind || !f.name) continue;
    if (kind === "m3u8") {
      m3u8s.push(f);
      continue;
    }
    const h = inferHeight(f);
    const key = h ? String(h) : "unknown";
    const existing = byHeight[key];
    if (!existing || fileScore(f) > fileScore(existing)) {
      byHeight[key] = f;
    }
  }

  const out = Object.keys(byHeight).map((k) => byHeight[k]);
  out.sort((a, b) => {
    const ha = inferHeight(a) || 0;
    const hb = inferHeight(b) || 0;
    if (hb !== ha) return hb - ha;
    return fileScore(b) - fileScore(a);
  });
  return out.concat(m3u8s);
}

export function episodeCode(name: string): { season: number; episode: number } | null {
  let m = name.match(/(\d{1,2})x(\d{1,3})/);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = name.match(/s(\d{1,2})e(\d{1,3})/i);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = name.match(/ep(?:isode)?[\s._-]*(\d{1,4})/i);
  if (m) return { season: 1, episode: parseInt(m[1], 10) };
  return null;
}

export interface IaEpisodeFile {
  title: string;
  filename: string;
  season: number;
  episode: number;
  file: IaFile;
}

/** Group episode-named video files (e.g. "01x01 Night of the Lizard.mp4"), best encode per episode. */
export function groupEpisodeFiles(files: IaFile[]): IaEpisodeFile[] {
  const byKey: Record<string, IaEpisodeFile> = {};
  for (const f of files || []) {
    const kind = playableKind(f);
    if (!kind || kind === "m3u8" || !f.name) continue;
    const code = episodeCode(f.name);
    if (!code) continue;
    const key = `${code.season}x${code.episode}`;
    const existing = byKey[key];
    if (!existing || fileScore(f) > fileScore(existing.file)) {
      byKey[key] = {
        title: cleanEpisodeTitle(f.name),
        filename: f.name,
        season: code.season,
        episode: code.episode,
        file: f,
      };
    }
  }
  const out = Object.keys(byKey).map((k) => byKey[k]);
  out.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return out;
}

export function cleanEpisodeTitle(filename: string): string {
  let t = filename.replace(/\.[a-z0-9]{2,4}$/i, "");
  t = t.replace(/[._]+/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  return t || filename;
}

/** True when an item is really a series bundle (many episode files), not one movie. */
export function isSeriesItem(files: IaFile[]): boolean {
  return groupEpisodeFiles(files).length >= 3;
}

function subtitleLanguage(filename: string): string {
  const n = filename.toLowerCase();
  if (/(^|[._-])en([._-]|$)/.test(n) || n.indexOf("english") !== -1) return "English";
  if (/(^|[._-])es([._-]|$)/.test(n) || n.indexOf("spanish") !== -1) return "Spanish";
  if (/(^|[._-])hi([._-]|$)/.test(n) || n.indexOf("hindi") !== -1) return "Hindi";
  return "Unknown";
}

function subBaseName(filename: string): string {
  return filename
    .replace(/\.(srt|vtt)$/i, "")
    .replace(/\.(asr|en|eng|es|hi|forced)$/i, "")
    .toLowerCase();
}

/**
 * Build TextTracks from .srt/.vtt files sitting next to the video.
 * When `forFilename` is set, keep only subtitles that belong to that video
 * (same base name, e.g. `movie.asr.srt` for `movie.mp4`) — or every subtitle
 * when there is only one of them.
 */
export function subtitleTracks(identifier: string, files: IaFile[], forFilename?: string): TextTracks {
  const subs = (files || []).filter((f) => {
    if (!f.name) return false;
    const ext = extOf(f.name);
    return ext === "srt" || ext === "vtt";
  });
  if (!subs.length) return [];

  let picked = subs;
  if (forFilename) {
    const videoBase = forFilename.replace(/\.[a-z0-9]{2,4}$/i, "").toLowerCase();
    const matched = subs.filter(
      (f) => subBaseName(f.name as string) === videoBase || videoBase.indexOf(subBaseName(f.name as string)) === 0,
    );
    picked = matched.length ? matched : subs.length === 1 ? subs : [];
  }

  return picked.map((f) => ({
    title: f.name as string,
    language: subtitleLanguage(f.name as string),
    type: extOf(f.name as string) === "vtt" ? ("text/vtt" as const) : ("application/x-subrip" as const),
    uri: downloadUrl(identifier, f.name as string),
  }));
}

async function getTimeoutMs(providerContext: ProviderContext): Promise<number> {
  try {
    const kv: any = (providerContext as any).kvStore;
    if (kv && typeof kv.get === "function") {
      const v = await kv.get("requestTimeoutSecs");
      const n = parseInt(String(v === undefined || v === null ? "" : v), 10);
      if (!isNaN(n)) return Math.min(60, Math.max(5, n)) * 1000;
    }
  } catch (e) {
    // fall through to the default
  }
  return 20000;
}

function buildUrl(base: string, params: Array<[string, string]>): string {
  const qs = params
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${base}?${qs}`;
}

export async function fetchMetadata(
  providerContext: ProviderContext,
  identifier: string,
  signal?: AbortSignal,
): Promise<IaMetadata> {
  const { axios, commonHeaders } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(`${IA_BASE}/metadata/${encodeURIComponent(identifier)}`, {
    headers: commonHeaders,
    signal,
    timeout,
  });
  const data = res.data || {};
  return {
    metadata: data.metadata || {},
    files: Array.isArray(data.files) ? data.files : [],
  };
}

export async function searchArchiveOrg(
  providerContext: ProviderContext,
  query: string,
  page: number,
  sort: string,
  signal?: AbortSignal,
): Promise<IaSearchDoc[]> {
  const { axios, commonHeaders } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const url = buildUrl(`${IA_BASE}/advancedsearch.php`, [
    ["q", query],
    ["fl[]", "identifier"],
    ["fl[]", "title"],
    ["fl[]", "year"],
    ["fl[]", "mediatype"],
    ["rows", "24"],
    ["page", String(Math.max(1, page || 1))],
    ["output", "json"],
    ["sort[]", sort],
  ]);
  const res = await axios.get(url, { headers: commonHeaders, signal, timeout });
  const docs = res.data && res.data.response ? res.data.response.docs : [];
  return Array.isArray(docs) ? docs : [];
}

export const DEFAULT_QUERY = "mediatype:(movies) AND collection:(feature_films)";
export const DEFAULT_SORT = "downloads desc";
