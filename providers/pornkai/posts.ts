import { Post, ProviderContext } from "../types";
import { cardToPost, fetchSearchCards } from "./pk";

// PornKai catalog rows run on its JSON search API
// (/api?method=search), which returns HTML card fragments —
// the same feed the site's infinite scroll consumes.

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
    try {
      const cards = await fetchSearchCards(providerContext, slug, "", pg, signal);
      return toPosts(cards);
    } catch (e) {
      return [];
    }
  }

  if (f === "/recent" || f === "/popular") {
    try {
      const cards = await fetchSearchCards(
        providerContext,
        "",
        f === "/popular" ? "popular" : "recent",
        pg,
        signal,
      );
      return toPosts(cards);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on the same /api?method=search feed.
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
    const cards = await fetchSearchCards(providerContext, q, "recent", pg, signal);
    return toPosts(cards);
  } catch (e) {
    return [];
  }
};
