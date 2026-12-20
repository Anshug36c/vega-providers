import { Post, ProviderContext } from "../types";

// Xvideos.com — classic server-rendered tube. Catalog feeds:
//   /new/<page>          newest videos (paginated, 1-based)
//   /best                monthly best (redirects to /best/YYYY-MM)
//   /tags/<slug>[/<n>]   tag/category pages
//   /?k=<query>&p=<n>    search (p is 0-based)
// Video pages are /video.<token>/<slug> and carry the player
// config inline (setVideoUrlHigh/Low MP4s + signed HLS master).

export const SITE = "https://www.xvideos.com";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function clean(s: unknown, max = 300): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function pageHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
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

export interface XvCard {
  path: string;
  title: string;
  image: string;
}

// Parse video cards out of any listing/search HTML page. Two
// card templates exist: div.frame-block (home/search/tags) and
// div.thumb-block (best), with matching title markup variants.
export function parseCardsHtml(providerContext: ProviderContext, html: string): XvCard[] {
  const out: XvCard[] = [];
  try {
    const ch: any = (providerContext as any).cheerio;
    if (!ch || typeof ch.load !== "function") return out;
    const $ = ch.load(html);
    const seen = new Set<string>();
    $("div.frame-block, div.thumb-block").each((_i: number, el: any) => {
      const $el = $(el);
      const href = $el.find('a[href*="/video."]').first().attr("href") || "";
      const m = String(href).match(/\/video\.([A-Za-z0-9]+)\//);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);

      // Title: p.title a[title] (classic) or div.title[title]
      // (best), else anchor text minus the duration span, else
      // the thumbnail alt text.
      const $titleA = $el.find("p.title a, div.title a").first();
      let title =
        ($titleA.attr("title") || $el.find("div.title").first().attr("title") || "")
          .replace(/\s+/g, " ")
          .trim();
      if (!title && $titleA.length) {
        const $clone = $titleA.clone();
        $clone.find("span.duration").remove();
        title = $clone.text().replace(/\s+/g, " ").trim();
      }

      // Thumbnails are lazy-loaded: src is a blank.gif
      // placeholder and the real image lives in data-src
      // (or the picture source's data-srcset).
      const $img = $el.find("img").first();
      const srcset = String($el.find("source[data-srcset]").first().attr("data-srcset") || "")
        .split(",")[0]
        .trim()
        .split(/\s+/)[0];
      const candidates = [
        $img.attr("data-src") || "",
        srcset,
        $img.attr("src") || "",
        $img.attr("data-mzl") || "",
      ];
      let image =
        candidates.find((c) => /^https?:\/\//i.test(c.trim()) && c.indexOf("blank") === -1) || "";
      if (image.indexOf("//") === 0) image = "https:" + image;
      if (!title) title = ($img.attr("alt") || "").replace(/\s+/g, " ").trim();

      out.push({ path: href, title, image });
    });
  } catch (e) {
    // fall through with whatever parsed
  }
  return out.filter((c) => c.path);
}

export async function fetchListing(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<XvCard[]> {
  const html = await fetchTextUrl(providerContext, url, pageHeaders(providerContext), signal);
  if (!html) return [];
  return parseCardsHtml(providerContext, html);
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are keyed by an opaque token in the path
// (/video.<token>/<slug>); the full path is kept as the link.
// ---------------------------------------------------------------------------

export function absVideoUrl(path: string): string {
  const t = String(path || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  return SITE + (t.indexOf("/") === 0 ? t : "/" + t);
}

export function parseXvLink(link: string): { path: string; token: string } {
  const raw = String(link || "").trim();
  const m = raw.match(/(\/video\.([A-Za-z0-9]+)\/[^\s"'<>]*)/);
  if (m) return { path: m[1], token: m[2] };
  const m2 = raw.match(/video\.([A-Za-z0-9]+)/);
  return { path: raw, token: m2 ? m2[1] : "" };
}

export function cardToPost(card: XvCard): Post | null {
  if (!card || !card.path) return null;
  const link = absVideoUrl(card.path);
  return {
    title: card.title || card.path,
    link,
    image: card.image || "",
  };
}

export interface XvVideoPage {
  title: string;
  image: string;
}

export async function fetchVideoPage(
  providerContext: ProviderContext,
  path: string,
  signal?: AbortSignal,
): Promise<XvVideoPage> {
  const html = await fetchTextUrl(
    providerContext,
    absVideoUrl(path),
    pageHeaders(providerContext),
    signal,
  );
  const out: XvVideoPage = { title: "", image: "" };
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
        .replace(/\s*-\s*XVIDEOS\.COM\s*$/i, "");
      out.image = $('meta[property="og:image"]').attr("content") || "";
    }
  } catch (e) {
    // fall through
  }
  return out;
}
