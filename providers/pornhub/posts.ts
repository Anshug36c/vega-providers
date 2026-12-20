import { Post, ProviderContext } from "../types";
import { SITE, cardToPost, fetchListing } from "./ph";

// Pornhub feeds (all 1-based paging via &page=):
//   /video[?o=mv|tr]          latest / most-viewed / top-rated
//   /video?c=<id>             category listing
//   /video/search?search=<q>  search

function toPosts(cards: any[]): Post[] {
  const out: Post[] = [];
  for (const card of cards || []) {
    const post = cardToPost(card);
    if (post) out.push(post);
  }
  return out;
}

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
    const cid = f.slice("/genre/".length).split("?")[0];
    if (!/^\d+$/.test(cid)) return [];
    try {
      const cards = await fetchListing(
        providerContext,
        `${SITE}/video?c=${cid}&page=${pg}`,
        signal,
      );
      return toPosts(cards);
    } catch (e) {
      return [];
    }
  }

  let base = "";
  if (f === "/latest") base = `${SITE}/video`;
  else if (f === "/popular") base = `${SITE}/video?o=mv`;
  else if (f === "/toprated") base = `${SITE}/video?o=tr`;
  else return [];

  try {
    const sep = base.indexOf("?") === -1 ? "?" : "&";
    const cards = await fetchListing(providerContext, `${base}${sep}page=${pg}`, signal);
    return toPosts(cards);
  } catch (e) {
    return [];
  }
};

// Search runs on /video/search?search=<q>&page=<n>.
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
    const cards = await fetchListing(
      providerContext,
      `${SITE}/video/search?search=${encodeURIComponent(q)}&page=${pg}`,
      signal,
    );
    return toPosts(cards);
  } catch (e) {
    return [];
  }
};
