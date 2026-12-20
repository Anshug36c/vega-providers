import { Post, ProviderContext } from "../types";
import {
  GENRE_IDS,
  TmdbCard,
  VmItem,
  cardToPost,
  fetchCatalogItems,
  fetchDiscover,
  fetchHomeItems,
  fetchNativeSearch,
  fetchTrendingItems,
  itemToPost,
} from "./vm";

// Vumeto's native lists (home / catalog / trending) are fixed-size sets
// with no pagination parameters, so those rows only yield page 1.
// Genre rows run on the keyless TMDB proxy and paginate normally.

function kindFilter(filter: string, prefix: string): string {
  if (filter.indexOf(prefix) !== 0) return "";
  return filter.slice(prefix.length).split("?")[0];
}

function matchesKind(item: VmItem, want: string): boolean {
  if (!want) return true;
  const kind = String((item && item.kind) || "");
  if (want === "movies") return kind === "movies";
  if (want === "series") return kind === "series" || kind === "cartoons";
  if (want === "anime") return kind === "anime";
  return true;
}

function toPosts(items: VmItem[]): Post[] {
  const out: Post[] = [];
  for (const item of items || []) {
    const post = itemToPost(item);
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

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("?")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) return [];
    const pg = Math.max(1, page || 1);
    const [movies, shows] = await Promise.all([
      fetchDiscover(providerContext, "movie", ids.movie, pg, signal).catch(() => [] as TmdbCard[]),
      fetchDiscover(providerContext, "tv", ids.tv, pg, signal).catch(() => [] as TmdbCard[]),
    ]);
    const out: Post[] = [];
    const n = Math.max(movies.length, shows.length);
    for (let i = 0; i < n; i++) {
      const m = movies[i] && cardToPost(movies[i], "movie");
      if (m) out.push(m);
      const t = shows[i] && cardToPost(shows[i], "tv");
      if (t) out.push(t);
    }
    return out;
  }

  // Native vumeto.live lists are single-page sets.
  if (page && page > 1) return [];

  if (f === "/trending") {
    try {
      return toPosts(await fetchTrendingItems(providerContext, signal));
    } catch (e) {
      return [];
    }
  }

  const homeKind = kindFilter(f, "/home/");
  if (homeKind) {
    try {
      const items = await fetchHomeItems(providerContext, signal);
      return toPosts(items.filter((it) => matchesKind(it, homeKind)));
    } catch (e) {
      return [];
    }
  }

  const catalogKind = kindFilter(f, "/catalog/");
  if (catalogKind) {
    try {
      const items = await fetchCatalogItems(providerContext, signal);
      return toPosts(items.filter((it) => matchesKind(it, catalogKind)));
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on vumeto.live's own keyless /api/search, which returns a
// single result set (no pagination), so only page 1 yields posts.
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
  if (page && page > 1) return [];
  try {
    const items = await fetchNativeSearch(providerContext, q, signal);
    return toPosts(items);
  } catch (e) {
    return [];
  }
};
