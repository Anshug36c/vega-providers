// Shared Miruro helpers for the Vega provider.
//
// Site: https://miruro.to (anime; React SPA). Two keyless backends:
//   1. AniList GraphQL (https://graphql.anilist.co) — catalog, search,
//      details. Public API, no key.
//   2. Miruro "secure pipe" — GET {mirror}/api/secure/pipe?e=<b64url(JSON)>
//      where the envelope is {path, method:"GET", query, body:null,
//      version:"0.1.0"} and the response is base64url(gzip(JSON)).
//      Mirrors: www.miruro.to/.tv/.bz/.ru (pipe is Cloudflare-gated for
//      datacenter IPs; from regular device networks it answers normally).
//      Used for: episodes?anilistId=, sources?episodeId=&provider=
//      &category=&anilistId= (episodeId is base64url of the raw episode id).
import { Post, ProviderContext } from "../types";

export const BASE = "https://miruro.to";
export const NO_IMAGE = "https://placehold.co/500x750/png?text=Miruro";
const ANILIST_URL = "https://graphql.anilist.co/";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const PIPE_MIRRORS = [
  "https://www.miruro.to",
  "https://www.miruro.tv",
  "https://www.miruro.bz",
  "https://www.miruro.ru",
];

// Preferred stream providers (order from the site's provider enum /
// public implementations). Unknown providers are appended after these.
export const PROVIDER_PREF = [
  "kiwi", "hop", "telli", "bun", "cog", "ally", "bee", "bonk", "dune",
  "moo", "twin", "pewe", "kuz", "nun", "zoro", "arc",
];

// Audio category preference within a provider.
export const CATEGORY_PREF = ["sub", "ssub", "dub"];

function siteHeaders(providerContext: ProviderContext): Record<string, string> {
  const h = { ...(providerContext.commonHeaders || {}) };
  if (!h["User-Agent"] && !h["user-agent"]) h["User-Agent"] = BROWSER_UA;
  return h;
}

export async function getTimeoutMs(providerContext: ProviderContext): Promise<number> {
  try {
    const kv: any = (providerContext as any).kvStore;
    if (kv && typeof kv.get === "function") {
      const v = await kv.get("requestTimeoutSecs");
      const n = parseInt(String(v === undefined || v === null ? "" : v), 10);
      if (!isNaN(n)) return Math.min(60, Math.max(5, n)) * 1000;
    }
  } catch (e) {
    // fall through
  }
  return 20000;
}

/** Headers for returned Stream objects. */
export function streamHeaders(): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Referer: `${BASE}/`,
    Origin: BASE,
  };
}

// ---------------------------------------------------------------------------
// AniList GraphQL
// ---------------------------------------------------------------------------

export interface AniMedia {
  id?: number;
  title?: { romaji?: string; english?: string; native?: string };
  coverImage?: { large?: string; extraLarge?: string };
  bannerImage?: string;
  format?: string;
  seasonYear?: number;
  averageScore?: number;
  genres?: string[];
  episodes?: number;
  status?: string;
  [key: string]: any;
}

export async function anilistQuery(
  providerContext: ProviderContext,
  query: string,
  variables: Record<string, any>,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  let res: any;
  try {
    res = await axios.post(
      ANILIST_URL,
      { query, variables },
      {
        headers: {
          ...siteHeaders(providerContext),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal,
        timeout,
        responseType: "json",
      },
    );
  } catch (err: any) {
    const errs = err && err.response && err.response.data && err.response.data.errors;
    if (Array.isArray(errs) && errs.length) {
      throw new Error("AniList: " + errs.map((e: any) => e.message).join("; "));
    }
    throw err;
  }
  const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data || {};
  if (data.errors && data.errors.length) {
    throw new Error("AniList: " + data.errors.map((e: any) => e.message).join("; "));
  }
  return data.data || {};
}

const MEDIA_FIELDS = `
  id
  title { romaji english native }
  coverImage { large extraLarge }
  bannerImage
  format
  season
  seasonYear
  episodes
  duration
  status
  averageScore
  genres
  isAdult
`;

/** Browse/search AniList. sort is an AniList MediaSort enum value. */
export async function fetchBrowse(
  providerContext: ProviderContext,
  opts: {
    page: number;
    perPage?: number;
    sort: string;
    genre?: string;
    formatIn?: string[];
    search?: string;
  },
  signal?: AbortSignal,
): Promise<AniMedia[]> {
  const variables: Record<string, any> = {
    page: Math.max(1, opts.page || 1),
    perPage: Math.min(50, Math.max(1, opts.perPage || 30)),
    sort: opts.sort,
  };
  const varDecls = ["$page: Int", "$perPage: Int", "$sort: [MediaSort]"];
  const args: string[] = ["type: ANIME", "isAdult: false", "sort: $sort"];
  if (opts.genre) {
    variables.genre = opts.genre;
    varDecls.push("$genre: String");
    args.push("genre: $genre");
  }
  if (opts.formatIn && opts.formatIn.length) {
    variables.formats = opts.formatIn;
    varDecls.push("$formats: [MediaFormat]");
    args.push("format_in: $formats");
  }
  if (opts.search) {
    variables.search = opts.search;
    varDecls.push("$search: String");
    args.push("search: $search");
  }
  const query = `
    query (${varDecls.join(", ")}) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { total currentPage hasNextPage }
        media(${args.join(", ")}) { ${MEDIA_FIELDS} }
      }
    }`;
  const data = await anilistQuery(providerContext, query, variables, signal);
  const page = (data && data.Page) || {};
  return Array.isArray(page.media) ? page.media : [];
}

export async function fetchMediaDetail(
  providerContext: ProviderContext,
  id: number,
  signal?: AbortSignal,
): Promise<any | null> {
  const query = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        idMal
        title { romaji english native }
        description(asHtml: false)
        coverImage { large extraLarge color }
        bannerImage
        format
        season
        seasonYear
        episodes
        duration
        status
        averageScore
        popularity
        genres
        synonyms
        siteUrl
        startDate { year month day }
        endDate { year month day }
        studios(isMain: true) { nodes { name isAnimationStudio } }
        nextAiringEpisode { episode airingAt timeUntilAiring }
      }
    }`;
  const data = await anilistQuery(providerContext, query, { id }, signal);
  return (data && data.Media) || null;
}

// ---------------------------------------------------------------------------
// Links / posts
// ---------------------------------------------------------------------------

export function decodeEntities(s: string): string {
  return String(s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#34;/g, '"')
    .replace(/&#(\d+);/g, (_m, n) => {
      const cp = parseInt(n, 10);
      return isNaN(cp) ? _m : String.fromCodePoint(cp);
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => {
      const cp = parseInt(n, 16);
      return isNaN(cp) ? _m : String.fromCodePoint(cp);
    });
}

export function stripHtml(s: string): string {
  return decodeEntities(String(s || "").replace(/<[^>]*>/g, " "));
}

export function mediaTitle(m: AniMedia): string {
  const t = (m && m.title) || {};
  return String(t.english || t.romaji || t.native || (m && m.id) || "").trim();
}

export function animeLink(anilistId: number | string): string {
  return `${BASE}/anime/${anilistId}`;
}

export interface MrParsedLink {
  anilistId?: number;
  provider?: string;
  category?: string;
  episodeId?: string;
  episode?: number;
}

export function parseMrLink(link: string): MrParsedLink {
  const out: MrParsedLink = {};
  if (!link) return out;
  const raw = String(link).trim();
  const m = raw.match(/\/(?:anime|info|watch)\/(\d+)/);
  if (m) out.anilistId = parseInt(m[1], 10);
  const q = (name: string): string => {
    const mm = raw.match(new RegExp("[?&]" + name + "=([^&#]+)"));
    if (!mm) return "";
    try {
      return decodeURIComponent(mm[1]);
    } catch (e) {
      return mm[1];
    }
  };
  const provider = q("provider");
  if (provider) out.provider = provider;
  const category = q("category");
  if (category) out.category = category;
  const episodeId = q("episodeId");
  if (episodeId) out.episodeId = episodeId;
  const ep = q("ep");
  if (ep && /^\d+(\.\d+)?$/.test(ep)) out.episode = parseFloat(ep);
  return out;
}

export function mediaToPost(m: AniMedia): Post | null {
  if (!m || typeof m.id !== "number") return null;
  if ((m as any).isAdult) return null;
  const title = stripHtml(mediaTitle(m)).trim();
  if (!title) return null;
  const image =
    (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) ||
    (m.bannerImage ? String(m.bannerImage) : "") ||
    NO_IMAGE;
  const post: Post = { title, link: animeLink(m.id), image };
  const year = String(m.seasonYear || "").slice(0, 4);
  if (/^\d{4}$/.test(year)) post.tag = year;
  return post;
}

export function mediasToPosts(items: AniMedia[]): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const m of items || []) {
    const post = mediaToPost(m);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

// ---------------------------------------------------------------------------
// Miruro secure pipe (GET)
// ---------------------------------------------------------------------------

function pipeHeaders(mirror: string): Record<string, string> {
  return {
    "User-Agent": BROWSER_UA,
    Referer: `${mirror}/`,
    Origin: mirror,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "sec-fetch-site": "same-origin",
    "sec-fetch-mode": "cors",
    "sec-fetch-dest": "empty",
    "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
  };
}

export async function pipeGet(
  providerContext: ProviderContext,
  path: string,
  query: Record<string, any>,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = Math.max(25000, await getTimeoutMs(providerContext));
  const envelope = { path, method: "GET", query, body: null, version: "0.1.0" };
  const e = b64urlEncode(utf8Encode(JSON.stringify(envelope)));

  let lastError: any = null;
  for (const mirror of PIPE_MIRRORS) {
    try {
      const res = await axios.get(`${mirror}/api/secure/pipe`, {
        params: { e },
        headers: pipeHeaders(mirror),
        signal,
        timeout,
        responseType: "text",
        validateStatus: () => true,
      });
      const status = res.status;
      const text = typeof res.data === "string" ? res.data : "";
      if (status !== 200) {
        lastError = new Error(`pipe HTTP ${status} (${mirror})`);
        continue;
      }
      return decodePipeResponse(text);
    } catch (err: any) {
      lastError = err;
    }
  }
  throw lastError || new Error("pipe: all mirrors failed");
}

export function decodePipeResponse(text: string): any {
  const body = String(text || "").trim();
  if (!body) throw new Error("pipe: empty response");
  if (body.charAt(0) === "{") return JSON.parse(body);
  const bytes = b64urlToBytes(body);
  const plain = gunzip(bytes);
  return JSON.parse(utf8Decode(plain));
}

export interface MrEpisode {
  id?: string;
  number?: number;
  title?: string;
  image?: string;
  airDate?: string;
  duration?: number;
  filler?: boolean;
  [key: string]: any;
}

export interface MrEpisodesData {
  providers?: Record<string, { episodes?: Record<string, MrEpisode[]> | MrEpisode[] }>;
  mappings?: Record<string, any>;
  [key: string]: any;
}

export async function fetchPipeEpisodes(
  providerContext: ProviderContext,
  anilistId: number,
  signal?: AbortSignal,
): Promise<MrEpisodesData> {
  const data = await pipeGet(providerContext, "episodes", { anilistId }, signal);
  return (data || {}) as MrEpisodesData;
}

export async function fetchPipeSources(
  providerContext: ProviderContext,
  opts: { episodeId: string; provider: string; category: string; anilistId: number },
  signal?: AbortSignal,
): Promise<any> {
  const encEpisodeId = b64urlEncode(utf8Encode(String(opts.episodeId || "")));
  return pipeGet(
    providerContext,
    "sources",
    {
      episodeId: encEpisodeId,
      provider: opts.provider,
      category: opts.category,
      anilistId: opts.anilistId,
    },
    signal,
  );
}

/** Ordered provider names: preferred first, then any others found. */
export function orderedProviders(data: MrEpisodesData): string[] {
  const present = Object.keys((data && data.providers) || {});
  const out: string[] = [];
  for (const p of PROVIDER_PREF) if (present.indexOf(p) !== -1) out.push(p);
  for (const p of present) if (out.indexOf(p) === -1) out.push(p);
  return out;
}

/** Episode list for one provider+category (handles list or map shapes). */
export function providerEpisodes(
  data: MrEpisodesData,
  provider: string,
  category: string,
): MrEpisode[] {
  const prov = data && data.providers ? data.providers[provider] : null;
  if (!prov) return [];
  const eps: any = prov.episodes;
  if (Array.isArray(eps)) return category === "sub" ? eps : [];
  if (eps && typeof eps === "object") {
    const list = eps[category];
    return Array.isArray(list) ? list : [];
  }
  return [];
}

export function capProvider(p: string): string {
  return p ? p.charAt(0).toUpperCase() + p.slice(1) : p;
}

// ---------------------------------------------------------------------------
// Byte/codec helpers + pure-JS gzip (inflate)
// ---------------------------------------------------------------------------

export function utf8Encode(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

export function utf8Decode(bytes: number[]): string {
  const td: any = (globalThis as any).TextDecoder;
  if (typeof td === "function") return new td("utf-8").decode(new Uint8Array(bytes));
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp = 0;
    let extra = 0;
    if (b0 < 0x80) cp = b0;
    else if ((b0 & 0xe0) === 0xc0) { cp = b0 & 0x1f; extra = 1; }
    else if ((b0 & 0xf0) === 0xe0) { cp = b0 & 0x0f; extra = 2; }
    else { cp = b0 & 0x07; extra = 3; }
    for (let j = 0; j < extra && i + 1 < bytes.length; j++) {
      i++;
      cp = (cp << 6) | (bytes[i] & 0x3f);
    }
    i++;
    if (cp >= 0xd800 && cp <= 0xdbff && i < bytes.length) {
      const b1 = bytes[i];
      if ((b1 & 0xc0) === 0x80) {
        i++;
        cp = 0x10000 + ((cp - 0xd800) << 10) + (b1 & 0x3f);
      }
    }
    out += String.fromCodePoint(cp);
  }
  return out;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function b64urlToBytes(input: string): number[] {
  const clean = String(input || "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const out: number[] = [];
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64_CHARS.indexOf(clean[i]);
    if (v === -1) continue;
    acc = (acc << 6) | v;
    nbits += 6;
    if (nbits >= 8) {
      nbits -= 8;
      out.push((acc >>> nbits) & 255);
    }
  }
  return out;
}

export function b64urlEncode(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[(b0 >> 2) & 63];
    out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += B64_CHARS[b2 & 63];
  }
  return out.replace(/\+/g, "-").replace(/\//g, "_");
}

// --- DEFLATE (RFC 1951) inflate + gzip wrapper ---

interface Huffman {
  counts: number[];
  symbols: number[];
  offsets: number[];
  firstCodes: number[];
}

function buildHuffman(lengths: number[]): Huffman {
  const counts: number[] = new Array(16).fill(0);
  for (const l of lengths) if (l > 0) counts[l]++;
  const offsets: number[] = new Array(16).fill(0);
  let sum = 0;
  for (let i = 1; i < 16; i++) { offsets[i] = sum; sum += counts[i]; }
  const symbols: number[] = new Array(lengths.length).fill(0);
  const cursor = offsets.slice();
  for (let sym = 0; sym < lengths.length; sym++) {
    const l = lengths[sym];
    if (l > 0) symbols[cursor[l]++] = sym;
  }
  // canonical first code of each length
  const firstCodes: number[] = new Array(16).fill(0);
  let code = 0;
  for (let len = 1; len <= 15; len++) {
    code = (code + counts[len - 1]) << 1;
    firstCodes[len] = code;
  }
  return { counts, symbols, offsets, firstCodes };
}

class BitReader {
  private buf: number[];
  private pos = 0;
  private bitBuf = 0;
  private bitCnt = 0;
  constructor(buf: number[]) {
    this.buf = buf;
  }
  readBit(): number {
    if (this.bitCnt === 0) {
      this.bitBuf = this.pos < this.buf.length ? this.buf[this.pos++] : 0;
      this.bitCnt = 8;
    }
    const b = this.bitBuf & 1;
    this.bitBuf >>= 1;
    this.bitCnt--;
    return b;
  }
  readBits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v |= this.readBit() << i;
    return v;
  }
  alignByte(): void {
    this.bitCnt = 0;
    this.bitBuf = 0;
  }
  readByte(): number {
    // assumes byte-aligned (after alignByte)
    return this.pos < this.buf.length ? this.buf[this.pos++] : 0;
  }
  decode(h: Huffman): number {
    let code = 0;
    for (let len = 1; len <= 15; len++) {
      code = (code << 1) | this.readBit();
      const cnt = h.counts[len];
      if (cnt === 0) continue;
      const idx = code - h.firstCodes[len];
      if (idx >= 0 && idx < cnt) return h.symbols[h.offsets[len] + idx];
    }
    throw new Error("inflate: invalid huffman code");
  }
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

export function inflate(data: number[]): number[] {
  const br = new BitReader(data);
  const out: number[] = [];
  let final = false;
  while (!final) {
    final = br.readBit() === 1;
    const type = br.readBits(2);
    if (type === 0) {
      br.alignByte();
      const len = br.readByte() | (br.readByte() << 8);
      br.readByte();
      br.readByte(); // NLEN
      for (let i = 0; i < len; i++) out.push(br.readByte());
    } else if (type === 1 || type === 2) {
      let litH: Huffman;
      let distH: Huffman;
      if (type === 1) {
        const litLen = new Array<number>(288).fill(8);
        for (let i = 144; i <= 255; i++) litLen[i] = 9;
        for (let i = 256; i <= 279; i++) litLen[i] = 7;
        litH = buildHuffman(litLen);
        distH = buildHuffman(new Array<number>(32).fill(5));
      } else {
        const hlit = br.readBits(5) + 257;
        const hdist = br.readBits(5) + 1;
        const hclen = br.readBits(4) + 4;
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const clLen = new Array<number>(19).fill(0);
        for (let i = 0; i < hclen; i++) clLen[order[i]] = br.readBits(3);
        const clH = buildHuffman(clLen);
        const lengths: number[] = new Array<number>(hlit + hdist).fill(0);
        let i = 0;
        while (i < hlit + hdist) {
          const sym = br.decode(clH);
          if (sym < 16) {
            lengths[i++] = sym;
          } else if (sym === 16) {
            const prev = lengths[i - 1];
            const rep = 3 + br.readBits(2);
            for (let k = 0; k < rep; k++) lengths[i++] = prev;
          } else if (sym === 17) {
            const rep = 3 + br.readBits(3);
            i += rep;
          } else {
            const rep = 11 + br.readBits(7);
            i += rep;
          }
        }
        litH = buildHuffman(lengths.slice(0, hlit));
        distH = buildHuffman(lengths.slice(hlit));
      }
      // decode block data
      for (;;) {
        const sym = br.decode(litH);
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          if (li >= LENGTH_BASE.length) throw new Error("inflate: bad length symbol");
          const len = LENGTH_BASE[li] + br.readBits(LENGTH_EXTRA[li]);
          const dsym = br.decode(distH);
          if (dsym >= DIST_BASE.length) throw new Error("inflate: bad distance symbol");
          const dist = DIST_BASE[dsym] + br.readBits(DIST_EXTRA[dsym]);
          let from = out.length - dist;
          if (from < 0) throw new Error("inflate: distance too far back");
          for (let k = 0; k < len; k++) out.push(out[from++]);
        }
      }
    } else {
      throw new Error("inflate: reserved block type");
    }
  }
  return out;
}

export function gunzip(bytes: number[]): number[] {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new Error("gunzip: not a gzip stream");
  }
  if (bytes[2] !== 8) throw new Error("gunzip: unsupported compression method");
  const flg = bytes[3];
  let p = 10;
  if (flg & 0x04) {
    const xlen = bytes[p] | (bytes[p + 1] << 8);
    p += 2 + xlen;
  }
  if (flg & 0x08) { while (p < bytes.length && bytes[p] !== 0) p++; p++; }
  if (flg & 0x10) { while (p < bytes.length && bytes[p] !== 0) p++; p++; }
  if (flg & 0x02) p += 2;
  return inflate(bytes.slice(p));
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

/** Detect the stream kind from a URL. */
export function streamKind(url: string): string {
  const u = (url || "").toLowerCase();
  if (u.indexOf(".mpd") !== -1 || u.indexOf("manifest.mpd") !== -1) return "mpd";
  if (u.indexOf(".m3u8") !== -1 || u.indexOf("/hls") !== -1 || u.indexOf("playlist") !== -1) return "m3u8";
  if (u.indexOf(".mkv") !== -1) return "mkv";
  if (u.indexOf(".webm") !== -1) return "webm";
  return "mp4";
}
