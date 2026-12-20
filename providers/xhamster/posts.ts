import { Post, ProviderContext } from "../types";
import { SITE, cardToPost, fetchListing } from "./xh";

// XHamster feeds (video data lives in window.initials JSON):
//   /                      homepage feed (?page=<n> paging)
//   /tags/<slug>[/<page>]  tag/category listing
//   /search/<q>?page=<n>   search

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
    const slug = f.slice("/genre/".length).split("?")[0];
    if (!slug) return [];
    const url = pg <= 1 ? `${SITE}/tags/${slug}` : `${SITE}/tags/${slug}/${pg}`;
    try {
      return toPosts(await fetchListing(providerContext, url, signal));
    } catch (e) {
      return [];
    }
  }

  if (f === "/home") {
    const url = pg <= 1 ? `${SITE}/` : `${SITE}/?page=${pg}`;
    try {
      return toPosts(await fetchListing(providerContext, url, signal));
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on /search/<q> (?page=<n> paging).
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
  const enc = encodeURIComponent(q).replace(/%20/g, "+");
  let url = `${SITE}/search/${enc}`;
  if (pg > 1) url += `?page=${pg}`;
  try {
    return toPosts(await fetchListing(providerContext, url, signal));
  } catch (e) {
    return [];
  }
};
