import { Post, ProviderContext } from "../types";

// Hanime.moe — Laravel + Inertia SSR app. Every page embeds its
// props as a JSON blob in a data-page attribute (cheerio decodes
// the entities for us). Catalog rows live in the home / trending /
// browse-videos / search page props; video pages carry the playable
// sources (Vimbed iframe embeds whose own Inertia props expose a
// keyless HLS master playlist + VTT subtitles).

export const SITE = "https://hanime.moe";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export function absUrl(u: unknown): string {
  const s = String(u ?? "");
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  return `${SITE}${s.startsWith("/") ? "" : "/"}${s}`;
}

export function clean(s: unknown, max = 300): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

export function titleOf(item: any): string {
  return String(item?.title || item?.name || "");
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
  });
  const data = res.data;
  return typeof data === "string" ? data : String(data || "");
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// Extract the Inertia page props from an SSR HTML document.
export function extractPropsFromHtml(providerContext: ProviderContext, html: string): any {
  try {
    const ch: any = (providerContext as any).cheerio;
    if (ch && typeof ch.load === "function") {
      const $ = ch.load(html);
      const raw = $("[data-page]").first().attr("data-page");
      if (raw) {
        const page = JSON.parse(raw);
        return page && typeof page === "object" ? page.props || {} : {};
      }
    }
  } catch (e) {
    // fall through to regex extraction
  }
  try {
    const m = String(html || "").match(/data-page="([^"]+)"/);
    if (m) {
      const page = JSON.parse(decodeEntities(m[1]));
      return page && typeof page === "object" ? page.props || {} : {};
    }
  } catch (e) {
    // no props
  }
  return {};
}

export async function fetchPageProps(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<any> {
  const full = /^https?:\/\//i.test(url) ? url : `${SITE}${url}`;
  const html = await fetchTextUrl(providerContext, full, apiHeaders(providerContext), signal);
  return extractPropsFromHtml(providerContext, html);
}

// ---------------------------------------------------------------------------
// Page fetchers (keyless SSR props)
// ---------------------------------------------------------------------------

export async function fetchHomeProps(providerContext: ProviderContext, signal?: AbortSignal): Promise<any> {
  return fetchPageProps(providerContext, "/", signal);
}

export async function fetchTrendingProps(
  providerContext: ProviderContext,
  page = 1,
  signal?: AbortSignal,
): Promise<any> {
  return fetchPageProps(providerContext, `/trending?page=${Math.max(1, page)}`, signal);
}

export async function fetchBrowseVideosProps(
  providerContext: ProviderContext,
  page = 1,
  tag?: string,
  signal?: AbortSignal,
): Promise<any> {
  const qs = [`page=${Math.max(1, page)}`];
  if (tag) qs.push(`tags=${encodeURIComponent(tag)}`);
  return fetchPageProps(providerContext, `/browse/videos?${qs.join("&")}`, signal);
}

export async function fetchSearchProps(
  providerContext: ProviderContext,
  query: string,
  page = 1,
  signal?: AbortSignal,
): Promise<any> {
  return fetchPageProps(
    providerContext,
    `/search?q=${encodeURIComponent(query)}&page=${Math.max(1, page)}`,
    signal,
  );
}

export async function fetchVideoProps(
  providerContext: ProviderContext,
  slug: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchPageProps(providerContext, `/videos/${encodeURIComponent(slug)}`, signal);
}

export async function fetchSeriesProps(
  providerContext: ProviderContext,
  slug: string,
  signal?: AbortSignal,
): Promise<any> {
  return fetchPageProps(providerContext, `/series/${encodeURIComponent(slug)}`, signal);
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are the streamable unit (/videos/<slug>);
// series pages list their videos (/series/<slug>).
// ---------------------------------------------------------------------------

export function videoLink(slug: string): string {
  return `${SITE}/videos/${slug}`;
}

export function seriesLink(slug: string): string {
  return `${SITE}/series/${slug}`;
}

export interface HmParsed {
  kind: "video" | "series" | "";
  slug: string;
}

export function parseHmLink(link: string): HmParsed {
  const s = String(link || "");
  const out: HmParsed = { kind: "", slug: "" };
  const m = s.match(/\/(videos|series)\/([a-z0-9][a-z0-9\-]*)/i);
  if (m) {
    out.kind = m[1].toLowerCase() === "series" ? "series" : "video";
    out.slug = m[2].toLowerCase();
  }
  return out;
}

export function cardToPost(item: any): Post | null {
  if (!item || typeof item !== "object") return null;
  const slug = String(item.slug || "").trim();
  const title = titleOf(item).trim();
  if (!slug || !title) return null;
  const isSeries =
    item.videos_count !== undefined && item.videos_count !== null && !item.published_at;
  const image =
    absUrl(item.poster) || absUrl(item.cover) || absUrl(item.thumbnail) || absUrl(item.banner);
  return {
    title,
    link: isSeries ? seriesLink(slug) : videoLink(slug),
    image,
  };
}

export function tagNames(tags: any): string[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((t: any) => String(typeof t === "string" ? t : t?.name || "").trim())
    .filter((t: string) => t.length > 0);
}
