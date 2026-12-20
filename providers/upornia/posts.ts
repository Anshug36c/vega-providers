import { Post, ProviderContext } from "../types";
import { cardToPost, fetchVideos } from "./tc";

// UPornia catalog rows run on the TubeCorp JSON API
// (/api/json/videos2/...); search uses /api/videos2.php.

function toPosts(cards: any[]): Post[] {
  const out: Post[] = [];
  for (const card of cards || []) {
    const post = cardToPost(card);
    if (post) out.push(post);
  }
  return out;
}

const SORTS: Record<string, string> = {
  "/latest": "latest-updates",
  "/popular": "most-popular",
  "/toprated": "top-rated",
};

export const getPosts = async function ({
  filter,
  page,
  providerContext,
  signal,
}: {
  filter: string;
  page: number;
  providerValue?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const f = String(filter || "");
  const pg = Math.max(1, page || 1);

  if (f.indexOf("/genre/") === 0) {
    const dir = f.slice("/genre/".length).split("?")[0];
    if (!dir) return [];
    try {
      const cards = await fetchVideos(
        providerContext,
        { sort: "latest-updates", section: "categories", objectId: dir, page: pg },
        signal,
      );
      return toPosts(cards);
    } catch (e) {
      return [];
    }
  }

  const sort = SORTS[f];
  if (sort) {
    try {
      const cards = await fetchVideos(providerContext, { sort, page: pg }, signal);
      return toPosts(cards);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on /api/videos2.php.
export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerContext,
  signal,
}: {
  searchQuery: string;
  page: number;
  providerValue?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const pg = Math.max(1, page || 1);
  try {
    const cards = await fetchVideos(providerContext, { search: q, page: pg }, signal);
    return toPosts(cards);
  } catch (e) {
    return [];
  }
};
