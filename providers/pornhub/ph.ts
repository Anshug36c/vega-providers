import { Post, ProviderContext } from "../types";

// Pornhub.com — server-rendered tube. Catalog feeds:
//   /video[?o=mv|tr]           latest / most-viewed / top-rated
//   /video?c=<id>              category listings
//   /video/search?search=<q>   search (all 1-based paging)
// Video pages are /view_video.php?viewkey=<vkey> and carry the
// player config inline (mediaDefinitions + signed get_media).
//
// NOTE: Pornhub serves two listing layouts — desktop
// (li.pcVideoListItem + img[data-thumb_url]) and mobile
// (li[data-video-vkey] + div.title a + a[data-poster]) — depending
// on the UA it sees. The parser below handles both, with a
// regex fallback that needs no cheerio at all.

export const SITE = "https://www.pornhub.com";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function clean(s: unknown, max = 300): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function pageHeaders(providerContext: ProviderContext): Record<string, string> {
  // Strip case-variants of the headers we set ourselves from
  // commonHeaders first — otherwise a lowercase "user-agent" from
  // the app can shadow our desktop UA and Pornhub serves the
  // mobile layout (or vice versa) unpredictably.
  const drop = new Set(["user-agent", "accept", "accept-language", "referer", "host"]);
  const base: Record<string, string> = {};
  const common: Record<string, string> = providerContext.commonHeaders || {};
  for (const k of Object.keys(common)) {
    if (!drop.has(k.toLowerCase())) base[k] = common[k];
  }
  return {
    ...base,
    "User-Agent": BROWSER_UA,
    Accept: "text/html,application/xhtml+xml,*/*",
    "Accept-Language": "en-US,en;q=0.9",
  };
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
    // fall through
  }
  return 30000;
}

export async function fetchTextUrl(
  providerContext: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(url, {
    headers,
    signal,
    timeout,
    responseType: "text",
    validateStatus: () => true,
    maxRedirects: 5,
  });
  const data = res.data;
  return typeof data === "string" ? data : String(data || "");
}

function decodeHtml(s: unknown): string {
  return String(s ?? "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, num) => String.fromCharCode(parseInt(num, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function stripTags(s: unknown): string {
  return decodeHtml(String(s ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function firstHttpUrl(cands: any[]): string {
  for (const c of cands) {
    const t = decodeHtml(c).trim();
    if (/^https?:\/\//i.test(t)) return t;
  }
  return "";
}

export interface PhCard {
  vkey: string;
  title: string;
  image: string;
  // Smaller signed variant (mobile cards carry a 160x120
  // thumbnailUrl in their kebab-menu JSON) — preferred source
  // for inlining since poster-sized PNGs are far too large.
  thumbSmall?: string;
}

// Regex-only card extraction (fallback when cheerio yields
// nothing — e.g. app runtime differences). Cards are anchored
// on data-video-vkey, present in both desktop and mobile layouts.
function parseCardsRegex(html: string): PhCard[] {
  const out: PhCard[] = [];
  const seen = new Set<string>();
  const starts: { v: string; idx: number }[] = [];
  const re = /data-video-vkey="([A-Za-z0-9]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) starts.push({ v: m[1], idx: m.index });

  for (let i = 0; i < starts.length; i++) {
    const v = starts[i].v;
    if (seen.has(v)) continue;
    const start = starts[i].idx;
    const end =
      i + 1 < starts.length ? starts[i + 1].idx : Math.min(html.length, start + 8000);
    const seg = html.slice(start, end);

    let title = "";
    const titleBlock = seg.match(
      new RegExp(
        `<(?:span|div)\\b[^>]*class="[^"]*title[^"]*"[^>]*>\\s*<a\\b[^>]*href="[^"]*viewkey=${v}[^"]*"[^>]*>([\\s\\S]*?)</a>`,
        "i",
      ),
    );
    if (titleBlock) title = stripTags(titleBlock[1]);
    if (!title) {
      const a1 = seg.match(
        new RegExp(
          `<a\\b[^>]*href="[^"]*viewkey=${v}[^"]*"[^>]*\\btitle="([^"]*)"`,
          "i",
        ),
      );
      const a2 = seg.match(
        new RegExp(
          `<a\\b[^>]*\\btitle="([^"]*)"[^>]*href="[^"]*viewkey=${v}[^"]*"`,
          "i",
        ),
      );
      title = decodeHtml((a1 && a1[1]) || (a2 && a2[1]) || "")
        .replace(/\s+/g, " ")
        .trim();
    }
    if (!title) {
      const anchorRe = new RegExp(
        `<a\\b[^>]*href="[^"]*viewkey=${v}[^"]*"[^>]*>([\\s\\S]*?)</a>`,
        "gi",
      );
      let am: RegExpExecArray | null;
      let best = "";
      while ((am = anchorRe.exec(seg)) !== null) {
        const t = stripTags(am[1]);
        if (t.length > best.length && !/^\d{1,3}:\d{2}(?::\d{2})?$/.test(t)) best = t;
      }
      title = best;
    }

    let image = "";
    const imgCands: string[] = [];
    const collect = (rx: RegExp) => {
      let mm: RegExpExecArray | null;
      while ((mm = rx.exec(seg)) !== null) imgCands.push(decodeHtml(mm[1]));
    };
    collect(/data-poster="([^"]+)"/gi);
    collect(/data-thumb_url="([^"]+)"/gi);
    collect(/data-src="(https?:\/\/[^"]+)"/gi);
    image = firstHttpUrl(imgCands);
    if (!image) {
      const imgRe = /<img\b[^>]*\bsrc="(https?:\/\/[^"]+)"/gi;
      let im: RegExpExecArray | null;
      while ((im = imgRe.exec(seg)) !== null) {
        const u = decodeHtml(im[1]);
        if (u.indexOf("pornhub_logo") !== -1 || u.indexOf("phLogo") !== -1) continue;
        image = u;
        break;
      }
    }

    let thumbSmall = "";
    {
      const un = seg
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&")
        .replace(/\\\//g, "/");
      const tm = un.match(/"thumbnailUrl"\s*:\s*"(https?:\/\/[^"]+)"/);
      if (tm && tm[1].indexOf("rs:fit:160:120") !== -1) thumbSmall = tm[1];
    }

    if (v && (title || image)) {
      seen.add(v);
      out.push({ vkey: v, title, image, thumbSmall });
    }
  }
  return out;
}

// Parse video cards out of any listing/search HTML page.
// Handles the desktop layout (li.pcVideoListItem) and the mobile
// layout (li[data-video-vkey] with div.title + data-poster).
export function parseCardsHtml(providerContext: ProviderContext, html: string): PhCard[] {
  const out: PhCard[] = [];
  try {
    const ch: any = (providerContext as any).cheerio;
    if (!ch || typeof ch.load !== "function") return parseCardsRegex(html);
    const $ = ch.load(html);
    const seen = new Set<string>();
    $("li.pcVideoListItem, li[data-video-vkey], [data-video-vkey]").each(
      (_i: number, el: any) => {
        const $el = $(el);
        const href = $el.find('a[href*="viewkey="]').first().attr("href") || "";
        const m =
          String($el.attr("data-video-vkey") || "").match(/^([A-Za-z0-9]+)$/) ||
          String(href).match(/viewkey=([A-Za-z0-9]+)/);
        if (!m || seen.has(m[1])) return;
        seen.add(m[1]);

        const $thumbA = $el.find('a[href*="viewkey="]').first();
        let title = (
          $thumbA.attr("title") ||
          $el.find('a[href*="viewkey="][title]').first().attr("title") ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!title) {
          title = $el
            .find("span.title a, div.title a")
            .first()
            .text()
            .replace(/\s+/g, " ")
            .trim();
        }
        if (!title) {
          title = ($el.find("img[alt]").first().attr("alt") || "")
            .replace(/\s+/g, " ")
            .trim();
        }

        // Desktop: img[data-thumb_url] (src is a data: placeholder).
        // Mobile: a[data-poster] on the thumb anchor.
        const $img = $thumbA.find("img").first();
        const image = firstHttpUrl([
          $thumbA.attr("data-poster"),
          $img.attr("data-thumb_url"),
          $img.attr("data-src"),
          $img.attr("src"),
          $el.find("img[data-thumb_url]").first().attr("data-thumb_url"),
          $el.find("img[data-src]").first().attr("data-src"),
          $el.find("[data-poster]").first().attr("data-poster"),
          $el.find('img[src^="http"]').first().attr("src"),
        ]);

        let thumbSmall = "";
        try {
          const more =
            $el.find("[data-more-action]").first().attr("data-more-action") || "";
          const hay = more.replace(/\\\//g, "/");
          const tm = hay.match(/"thumbnailUrl"\s*:\s*"(https?:\/\/[^"]+)"/);
          if (tm && tm[1].indexOf("rs:fit:160:120") !== -1) thumbSmall = tm[1];
        } catch (e) {
          // best-effort small-thumb extraction
        }

        out.push({ vkey: m[1], title, image, thumbSmall });
      },
    );
  } catch (e) {
    // fall through to regex extraction below
  }
  return out.length ? out.filter((c) => c.vkey) : parseCardsRegex(html);
}

// ---------------------------------------------------------------------------
// Thumbnail inlining. Pornhub's modern thumbnails (pix-*.phncdn.com
// signed ?hash=/hdnea= URLs) return 403 unless the request carries
// a pornhub.com Referer — which the app's image loader does not
// send, so signed thumbs render as broken images in-app. We fetch
// them here (desktop UA + Referer, same session as the listing)
// and inline as data URIs. Unsigned thumbs (ei.phncdn.com) load
// fine bare and are left as plain URLs. Any failure keeps the
// original URL, so listings degrade to the previous behaviour.
// ---------------------------------------------------------------------------

const B64CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64encodeBytes(bytes: Uint8Array): string {
  let out = "";
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < n ? bytes[i + 1] : 0;
    const b2 = i + 2 < n ? bytes[i + 2] : 0;
    out += B64CHARS.charAt(b0 >> 2);
    out += B64CHARS.charAt(((b0 & 3) << 4) | (b1 >> 4));
    out += i + 1 < n ? B64CHARS.charAt(((b1 & 15) << 2) | (b2 >> 6)) : "=";
    out += i + 2 < n ? B64CHARS.charAt(b2 & 63) : "=";
  }
  return out;
}

function toUint8Array(data: any): Uint8Array | null {
  if (!data) return null;
  try {
    if (data instanceof Uint8Array) return data;
    if (
      typeof ArrayBuffer !== "undefined" &&
      data instanceof ArrayBuffer
    )
      return new Uint8Array(data);
    if (Array.isArray(data)) return Uint8Array.from(data as number[]);
    if (typeof data === "string") {
      const a = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) a[i] = data.charCodeAt(i) & 0xff;
      return a;
    }
    if (typeof data.length === "number") {
      const a = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) a[i] = Number(data[i]) & 0xff;
      return a;
    }
  } catch (e) {
    return null;
  }
  return null;
}

function sniffImageType(b: Uint8Array): string {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return "image/jpeg";
  if (
    b.length >= 4 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47
  )
    return "image/png";
  if (b.length >= 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
    return "image/gif";
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp";
  return "";
}

function isSignedPixThumb(u: string): boolean {
  return /phncdn\.com/i.test(u) && /[?&](hash|hdnea)=/.test(u);
}

const THUMB_MAX_BYTES = 220 * 1024;
const THUMB_TOTAL_MAX = 4 * 1024 * 1024;

async function fetchThumbDataUri(
  providerContext: ProviderContext,
  url: string,
  timeoutMs: number,
): Promise<string> {
  const { axios } = providerContext;
  const headers = {
    ...pageHeaders(providerContext),
    Referer: "https://www.pornhub.com/",
  };
  const res: any = await axios.get(url, {
    headers,
    timeout: timeoutMs,
    responseType: "arraybuffer",
    validateStatus: () => true,
    maxRedirects: 5,
    transformResponse: [(d: any) => d],
  });
  const status = Number(res && res.status);
  if (!(status >= 200 && status < 300)) return "";
  const bytes = toUint8Array(res.data);
  if (!bytes || !bytes.length || bytes.length > THUMB_MAX_BYTES) return "";
  let ct = "";
  try {
    const h = (res.headers && res.headers["content-type"]) || "";
    ct = String(h).split(";")[0].trim().toLowerCase();
  } catch (e) {
    // fall through to sniffing
  }
  if (ct.indexOf("image/") !== 0) ct = sniffImageType(bytes);
  if (!ct) return "";
  return `data:${ct};base64,${b64encodeBytes(bytes)}`;
}

async function inlineCardThumbs(
  providerContext: ProviderContext,
  cards: PhCard[],
): Promise<void> {
  const jobs: { card: PhCard; cands: string[] }[] = [];
  for (const c of cards) {
    const cands: string[] = [];
    for (const u of [c.thumbSmall || "", c.image || ""]) {
      if (u && isSignedPixThumb(u) && cands.indexOf(u) === -1) cands.push(u);
    }
    if (cands.length) jobs.push({ card: c, cands });
  }
  if (!jobs.length) return;
  const timeoutMs = Math.min(await getTimeoutMs(providerContext), 12000);
  let totalBytes = 0;
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      if (totalBytes > THUMB_TOTAL_MAX) return;
      for (const u of job.cands) {
        try {
          const uri = await fetchThumbDataUri(providerContext, u, timeoutMs);
          if (uri) {
            job.card.image = uri;
            totalBytes += uri.length;
            break;
          }
        } catch (e) {
          // try next candidate, else keep original URL
        }
      }
    }
  };
  const pool: Promise<void>[] = [];
  const width = Math.min(6, jobs.length);
  for (let i = 0; i < width; i++) pool.push(worker());
  await Promise.all(pool);
}

export async function fetchListing(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<PhCard[]> {
  const headers = pageHeaders(providerContext);
  const html = await fetchTextUrl(providerContext, url, headers, signal);
  let cards = parseCardsHtml(providerContext, html);
  if (!cards.length) {
    // Retry on the apex domain — helps when www is blocked or
    // serves a variant our parser cannot read.
    const alt = url.replace("https://www.pornhub.com/", "https://pornhub.com/");
    if (alt !== url) {
      const html2 = await fetchTextUrl(providerContext, alt, headers, signal);
      cards = parseCardsHtml(providerContext, html2);
    }
  }
  try {
    await inlineCardThumbs(providerContext, cards);
  } catch (e) {
    // thumbnail inlining is best-effort; raw listing still returns
  }
  return cards;
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are keyed by viewkey
// (/view_video.php?viewkey=<vkey>).
// ---------------------------------------------------------------------------

export function absPhUrl(path: string): string {
  const t = String(path || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  return SITE + (t.indexOf("/") === 0 ? t : "/" + t);
}

export function viewUrl(vkey: string): string {
  return `${SITE}/view_video.php?viewkey=${vkey}`;
}

export function parsePhLink(link: string): { vkey: string } {
  const m = String(link || "").match(/viewkey=([A-Za-z0-9]+)/);
  return { vkey: m ? m[1] : "" };
}

export function cardToPost(card: PhCard): Post | null {
  if (!card || !card.vkey) return null;
  return {
    title: card.title || card.vkey,
    link: viewUrl(card.vkey),
    image: card.image || "",
  };
}

export interface PhVideoPage {
  title: string;
  image: string;
}

export async function fetchVideoPage(
  providerContext: ProviderContext,
  vkey: string,
  signal?: AbortSignal,
): Promise<PhVideoPage> {
  const html = await fetchTextUrl(
    providerContext,
    viewUrl(vkey),
    pageHeaders(providerContext),
    signal,
  );
  const out: PhVideoPage = { title: "", image: "" };
  if (!html) return out;
  try {
    const ch: any = (providerContext as any).cheerio;
    if (ch && typeof ch.load === "function") {
      const $ = ch.load(html);
      out.title = $("title")
        .first()
        .text()
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\s*-\s*Pornhub\.com\s*$/i, "");
      out.image = $('meta[property="og:image"]').attr("content") || "";
    }
  } catch (e) {
    // fall through
  }
  return out;
}
