import { Post, ProviderContext } from "../types";
import { SITE, cardToPost, fetchListing } from "./xv";

// Xvideos.com feeds:
//   /new/<page>              newest (1-based)
//   /best                    monthly best (single page)
//   /tags/<slug>[/<page>]    tag/category listing
//   /?k=<query>&p=<n>        search (n is 0-based)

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
    const url =
      pg <= 1 ? `${SITE}/tags/${slug}` : `${SITE}/tags/${slug}/${pg}`;
    try {
      return toPosts(await fetchListing(providerContext, url, signal));
    } catch (e) {
      return [];
    }
  }

  if (f === "/new") {
    try {
      return toPosts(await fetchListing(providerContext, `${SITE}/new/${pg}`, signal));
    } catch (e) {
      return [];
    }
  }

  if (f === "/best") {
    // The monthly best listing is a single page.
    if (pg > 1) return [];
    try {
      return toPosts(await fetchListing(providerContext, `${SITE}/best`, signal));
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on /?k=<query> (0-based p= paging).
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
  let url = `${SITE}/?k=${enc}`;
  if (pg > 1) url += `&p=${pg - 1}`;
  try {
    return toPosts(await fetchListing(providerContext, url, signal));
  } catch (e) {
    return [];
  }
};
