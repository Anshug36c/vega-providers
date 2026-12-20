import { Post, ProviderContext } from "../types";

// XHamster.com — Nuxt SSR tube. Listing pages (home, search,
// tags/categories) embed video data as JSON in window.initials
// (videoThumbProps objects with title/thumbURL/pageURL); there
// are no plain anchor cards to scrape. Video pages are
// /videos/<slug>-<id> and their initials carry the player
// config with signed HLS/MP4 URLs inline.

export const SITE = "https://xhamster.com";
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

function unescapeJsonString(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch (e) {
    return String(s || "")
      .replace(/\\"/g, '"')
      .replace(/\\\//g, "/")
      .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) =>
        String.fromCharCode(parseInt(hex, 16)),
      );
  }
}

export interface XhCard {
  url: string;
  title: string;
  image: string;
}

// Extract video cards from the initials JSON embedded in listing
// pages. Each videoThumbProps object carries title (before
// pageURL) and thumbURL (after pageURL) in compact JSON.
export function parseCardsHtml(_providerContext: ProviderContext, html: string): XhCard[] {
  const out: XhCard[] = [];
  const seen = new Set<string>();
  const re = /"pageURL":"(https:\/\/xhamster\.com\/videos\/[^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const url = m[1];
    if (seen.has(url)) continue;
    const idx = m.index;
    const before = html.slice(Math.max(0, idx - 800), idx);
    const after = html.slice(idx, idx + 800);
    let title = "";
    const titles = [...before.matchAll(/"title":"((?:[^"\\]|\\.)*)"/g)];
    if (titles.length) title = unescapeJsonString(titles[titles.length - 1][1]);
    const um = after.match(/"thumbURL":"((?:[^"\\]|\\.)*)"/);
    const image = um ? unescapeJsonString(um[1]) : "";
    title = title.replace(/\s+/g, " ").trim();
    if (!title) continue;
    seen.add(url);
    out.push({ url, title, image });
  }
  return out;
}

export async function fetchListing(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<XhCard[]> {
  const html = await fetchTextUrl(providerContext, url, pageHeaders(providerContext), signal);
  if (!html) return [];
  return parseCardsHtml(providerContext, html);
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are /videos/<slug>-<id>; the id token is
// the trailing segment after the last "-" (id-only URLs resolve
// via redirect to the canonical slug).
// ---------------------------------------------------------------------------

export function absXhUrl(path: string): string {
  const t = String(path || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  return SITE + (t.indexOf("/") === 0 ? t : "/" + t);
}

export function parseXhLink(link: string): { path: string; token: string } {
  const raw = String(link || "").trim();
  const m = raw.match(/(\/videos\/[^\s"'<>]+)/);
  if (!m) return { path: raw, token: "" };
  const seg = m[1].split("/").pop() || "";
  const token = seg.indexOf("-") !== -1 ? seg.split("-").pop() || "" : seg;
  return { path: m[1], token };
}

export function cardToPost(card: XhCard): Post | null {
  if (!card || !card.url) return null;
  return {
    title: card.title || card.url,
    link: absXhUrl(card.url),
    image: card.image || "",
  };
}

export interface XhVideoPage {
  title: string;
  image: string;
}

export async function fetchVideoPage(
  providerContext: ProviderContext,
  path: string,
  signal?: AbortSignal,
): Promise<XhVideoPage> {
  const html = await fetchTextUrl(
    providerContext,
    absXhUrl(path),
    pageHeaders(providerContext),
    signal,
  );
  const out: XhVideoPage = { title: "", image: "" };
  if (!html) return out;
  try {
    const ch: any = (providerContext as any).cheerio;
    if (ch && typeof ch.load === "function") {
      const $ = ch.load(html);
      out.image = $('meta[property="og:image"]').attr("content") || "";
      const t = $("title").first().text();
      if (t) out.title = t.replace(/\s+/g, " ").trim();
    }
  } catch (e) {
    // fall through
  }
  if (!out.title) {
    const mi = html.match(/window\.initials\s*=\s*(\{.*?\});?\s*<\/script>/s);
    if (mi) {
      try {
        const ini = JSON.parse(mi[1]);
        out.title = String(
          ini?.videoModel?.title || ini?.videoTitle?.pageTitle || ini?.videoEntity?.title || "",
        );
      } catch (e) {
        // fall through
      }
    }
  }
  return out;
}
