import { Post, ProviderContext } from "../types";

// PornKai.com — classic server-rendered aggregator tube. Catalog
// rows come from its JSON search API (GET /api?method=search
// returns an HTML fragment of video cards) — the same endpoint the
// site's infinite scroll uses. Video pages (/view?key=<id>) carry
// a single origin-tube iframe embed (Pornhub / XVideos / PornL /
// TXXX / xHamster), resolved per-host in stream.ts.

export const SITE = "https://pornkai.com";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function clean(s: unknown, max = 300): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function apiHeaders(providerContext: ProviderContext): Record<string, string> {
  return {
    ...(providerContext.commonHeaders || {}),
    "User-Agent": BROWSER_UA,
    Referer: `${SITE}/`,
    Accept: "text/html,application/xhtml+xml,*/*",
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

export interface PkCard {
  key: string;
  title: string;
  image: string;
}

// Parse video cards out of a listing/search HTML fragment.
export function parseCardsHtml(providerContext: ProviderContext, html: string): PkCard[] {
  const out: PkCard[] = [];
  try {
    const ch: any = (providerContext as any).cheerio;
    if (!ch || typeof ch.load !== "function") return out;
    const $ = ch.load(html);
    const seen = new Set<string>();
    $(".thumbnail").each((_i: number, el: any) => {
      const $el = $(el);
      const href = $el.find('a[href*="/view?key="]').first().attr("href") || "";
      const m = String(href).match(/key=([A-Za-z0-9_]+)/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);
      const title = $el.find("a.thumbnail_title").first().text().replace(/\s+/g, " ").trim();
      const $img = $el.find("img").first();
      // Cards past the first few are lazy-loaded: src is a 1px
      // data: placeholder and the real thumbnail lives in
      // data-src (data-xham holds the preview-frame strip).
      const candidates = [
        $img.attr("data-src") || "",
        $img.attr("src") || "",
        String($img.attr("data-xham") || "").split(";")[0].trim(),
      ];
      let image =
        candidates.find((c) => /^https?:\/\//i.test(c.trim())) ||
        candidates.find((c) => c && c.indexOf("data:") !== 0) ||
        "";
      if (image && image.indexOf("//") === 0) image = "https:" + image;
      else if (image && image.indexOf("/") === 0) image = SITE + image;
      out.push({ key: m[1], title, image });
    });
  } catch (e) {
    // fall through with whatever parsed
  }
  return out.filter((c) => c.key);
}

export async function fetchSearchCards(
  providerContext: ProviderContext,
  query: string,
  sort: string,
  page = 1,
  signal?: AbortSignal,
): Promise<PkCard[]> {
  const url = `${SITE}/api?method=search&query=${encodeURIComponent(query || "")}&sort=${encodeURIComponent(sort || "")}&page=${Math.max(1, page)}`;
  const text = await fetchTextUrl(
    providerContext,
    url,
    {
      ...apiHeaders(providerContext),
      Referer: `${SITE}/videos`,
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
    },
    signal,
  );
  if (!text) return [];
  let j: any;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return [];
  }
  const frag = typeof j?.html === "string" ? j.html : text;
  return parseCardsHtml(providerContext, frag);
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are keyed by an opaque source-prefixed id
// ("pl4054081", "ph623ea60db802d", "xv92756686", ...).
// ---------------------------------------------------------------------------

export function viewLink(key: string): string {
  return `${SITE}/view?key=${key}`;
}

export function parsePkLink(link: string): { key: string } {
  const m = String(link || "").match(/key=([A-Za-z0-9_]+)/);
  return { key: m ? m[1] : "" };
}

export function cardToPost(card: PkCard): Post | null {
  if (!card || !card.key) return null;
  return {
    title: card.title || card.key,
    link: viewLink(card.key),
    image: card.image || "",
  };
}

export interface PkViewPage {
  embedUrl: string;
  title: string;
  image: string;
}

const EMBED_HOSTS =
  /(pornhub\.com|xvideos\.com|xnxx\.com|xhamster\.com|xh\.partners|pornl\.com|videopornl\.com|txxx|videotxxx)/i;

export async function fetchViewPage(
  providerContext: ProviderContext,
  key: string,
  signal?: AbortSignal,
): Promise<PkViewPage> {
  const html = await fetchTextUrl(
    providerContext,
    viewLink(key),
    apiHeaders(providerContext),
    signal,
  );
  const out: PkViewPage = { embedUrl: "", title: "", image: "" };
  if (!html) return out;
  try {
    const ch: any = (providerContext as any).cheerio;
    if (ch && typeof ch.load === "function") {
      const $ = ch.load(html);
      out.title = $("title").first().text().replace(/\s+/g, " ").trim().replace(/\s*-\s*PornKai\.com\s*$/i, "");
      out.image =
        $('img.vid_thumbnail').first().attr("src") ||
        $('meta[property="og:image"]').attr("content") ||
        "";
      let fallback = "";
      $("iframe").each((_i: number, el: any) => {
        const src = $(el).attr("src") || "";
        if (!src) return;
        if (!fallback) fallback = src;
        if (!out.embedUrl && EMBED_HOSTS.test(src)) out.embedUrl = src;
      });
      if (!out.embedUrl) out.embedUrl = fallback;
    }
  } catch (e) {
    // fall through
  }
  return out;
}
