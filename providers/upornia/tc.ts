import { Post, ProviderContext } from "../types";

// UPornia.com — TubeCorp-engine tube (same stack as PornL / TXXX).
// The site is a Vue SPA; catalog data comes from its JSON API:
//   /api/json/videos2/14400/str/<sort>/60/<section>.<object>.<page>.all...json
//   /api/videos2.php?params=.../relevance/60/search..<page>.all..&s=<q>
//   /api/json/video/14400/<b1>/<b3>/<id>.json   (single-video meta)
//   /api/videofile.php?video_id=<id>&lifetime=8640000  (files, in stream.ts)
// Video pages are /videos/<id>/<slug>/.

export const SITE = "https://upornia.com";
export const LABEL = "UPornia";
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
    Accept: "application/json",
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

export async function fetchJsonUrl(
  providerContext: ProviderContext,
  url: string,
  signal?: AbortSignal,
): Promise<any> {
  const { axios } = providerContext;
  const timeout = await getTimeoutMs(providerContext);
  const res = await axios.get(url, {
    headers: apiHeaders(providerContext),
    signal,
    timeout,
    responseType: "text",
    validateStatus: () => true,
    maxRedirects: 5,
  });
  const data = res.data;
  const text = typeof data === "string" ? data : String(data || "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

export interface TcItem {
  video_id: string;
  dir: string;
  title: string;
  image: string;
}

function itemToCard(it: any): TcItem | null {
  const id = String(it?.video_id || "");
  if (!id) return null;
  return {
    video_id: id,
    dir: String(it?.dir || ""),
    title: String(it?.title || ""),
    image: String(it?.scr || ""),
  };
}

export async function fetchVideos(
  providerContext: ProviderContext,
  opts: { sort?: string; section?: string; objectId?: string; page?: number; search?: string },
  signal?: AbortSignal,
): Promise<TcItem[]> {
  const page = Math.max(1, opts.page || 1);
  let url: string;
  if (opts.search !== undefined && opts.search !== null && opts.search !== "") {
    const enc = encodeURIComponent(opts.search);
    url = `${SITE}/api/videos2.php?params=14400/str/relevance/60/search..${page}.all..&s=${enc}`;
  } else {
    const sort = opts.sort || "latest-updates";
    const section = opts.section || "";
    const objectId = opts.objectId || "";
    url = `${SITE}/api/json/videos2/14400/str/${sort}/60/${section}.${objectId}.${page}.all...json`;
  }
  const j = await fetchJsonUrl(providerContext, url, signal);
  const items = Array.isArray(j?.videos) ? j.videos : [];
  const out: TcItem[] = [];
  for (const it of items) {
    const card = itemToCard(it);
    if (card) out.push(card);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Link helpers. Videos are keyed by numeric id (/videos/<id>/<slug>/).
// ---------------------------------------------------------------------------

export function videoUrl(id: string, dir = ""): string {
  return dir ? `${SITE}/videos/${id}/${dir}/` : `${SITE}/videos/${id}/`;
}

export function parseTcLink(link: string): { id: string } {
  const m = String(link || "").match(/\/videos\/(\d+)\//);
  return { id: m ? m[1] : "" };
}

export function cardToPost(card: TcItem): Post | null {
  if (!card || !card.video_id) return null;
  return {
    title: card.title || card.video_id,
    link: videoUrl(card.video_id, card.dir),
    image: card.image || "",
  };
}

export interface TcVideoMeta {
  title: string;
  image: string;
  description: string;
}

export async function fetchVideoMeta(
  providerContext: ProviderContext,
  id: string,
  signal?: AbortSignal,
): Promise<TcVideoMeta> {
  const out: TcVideoMeta = { title: "", image: "", description: "" };
  const n = parseInt(id, 10);
  if (isNaN(n)) return out;
  const b1 = 1000000 * Math.floor(n / 1000000);
  const b3 = 1000 * Math.floor(n / 1000);
  const j = await fetchJsonUrl(
    providerContext,
    `${SITE}/api/json/video/14400/${b1}/${b3}/${id}.json`,
    signal,
  );
  const v = j?.video || {};
  out.title = String(v.title || "");
  out.image = String(v.thumbsrc || v.thumb || "");
  out.description = String(v.description || "");
  return out;
}
