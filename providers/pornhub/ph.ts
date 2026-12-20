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

    if (v && (title || image)) {
      seen.add(v);
      out.push({ vkey: v, title, image });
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

        out.push({ vkey: m[1], title, image });
      },
    );
  } catch (e) {
    // fall through to regex extraction below
  }
  return out.length ? out.filter((c) => c.vkey) : parseCardsRegex(html);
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
