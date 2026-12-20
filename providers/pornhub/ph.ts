import { Post, ProviderContext } from "../types";

// Pornhub.com — server-rendered tube. Catalog feeds:
//   /video[?o=mv|tr]           latest / most-viewed / top-rated
//   /video?c=<id>              category listings
//   /video/search?search=<q>   search (all 1-based paging)
// Video pages are /view_video.php?viewkey=<vkey> and carry the
// player config inline (mediaDefinitions + signed get_media).

export const SITE = "https://www.pornhub.com";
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

export interface PhCard {
  vkey: string;
  title: string;
  image: string;
}

// Parse video cards out of any listing/search HTML page.
export function parseCardsHtml(providerContext: ProviderContext, html: string): PhCard[] {
  const out: PhCard[] = [];
  try {
    const ch: any = (providerContext as any).cheerio;
    if (!ch || typeof ch.load !== "function") return out;
    const $ = ch.load(html);
    const seen = new Set<string>();
    $("li.pcVideoListItem").each((_i: number, el: any) => {
      const $el = $(el);
      const href = $el.find('a[href*="viewkey="]').first().attr("href") || "";
      const m =
        String(href).match(/viewkey=([A-Za-z0-9]+)/) ||
        String($el.attr("data-video-vkey") || "").match(/^([A-Za-z0-9]+)$/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);

      const $thumbA = $el.find("a.linkVideoThumb").first();
      let title = ($thumbA.attr("title") || "").replace(/\s+/g, " ").trim();
      if (!title) {
        title = $el
          .find("span.title a")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim();
      }

      // Thumbs are lazy: src is a data: placeholder and the real
      // image URL lives in data-thumb_url.
      const $img = $el.find("img").first();
      const candidates = [$img.attr("data-thumb_url") || "", $img.attr("src") || ""];
      const image =
        candidates.find((c) => /^https?:\/\//i.test(c.trim())) || "";

      out.push({ vkey: m[1], title, image });
    });
  } catch (e) {
    // fall through with whatever parsed
  }
  return out.filter((c) => c.vkey);
}

export async function fetchListing(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<PhCard[]> {
  const html = await fetchTextUrl(providerContext, url, pageHeaders(providerContext), signal);
  if (!html) return [];
  return parseCardsHtml(providerContext, html);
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
