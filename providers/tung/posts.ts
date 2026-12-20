import { Post, ProviderContext } from "../types";
import {
  GENRE_IDS,
  cardToPost,
  fetchBrowse,
  fetchHome,
  fetchSearch,
} from "./tg";

// TungTube's catalog runs on its own keyless /api and paginates on
// the browse/genre rows. The home hero row is a single fixed set.

function toPosts(items: any[]): Post[] {
  const out: Post[] = [];
  for (const item of items || []) {
    const post = cardToPost(item);
    if (post) out.push(post);
  }
  return out;
}

function mergeRows(a: any[], b: any[]): Post[] {
  const out: Post[] = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const pa = a[i] && cardToPost(a[i]);
    if (pa) out.push(pa);
    const pb = b[i] && cardToPost(b[i]);
    if (pb) out.push(pb);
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
    const ids = GENRE_IDS[slug];
    if (!ids) return [];
    const [movies, shows] = await Promise.all([
      ids.movie
        ? fetchBrowse(providerContext, "movie", pg, ids.movie, undefined, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
      ids.tv
        ? fetchBrowse(providerContext, "tv", pg, ids.tv, undefined, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
    ]);
    return mergeRows(movies, shows);
  }

  if (f === "/trending") {
    if (pg > 1) return [];
    try {
      const home = await fetchHome(providerContext, signal);
      return toPosts(Array.isArray(home?.hero) ? home.hero : []);
    } catch (e) {
      return [];
    }
  }

  if (f === "/anime") {
    const [shows, movies] = await Promise.all([
      fetchBrowse(providerContext, "tv", pg, 16, "ja", signal).catch(() => [] as any[]),
      fetchBrowse(providerContext, "movie", pg, 16, "ja", signal).catch(() => [] as any[]),
    ]);
    return mergeRows(shows, movies);
  }

  // "/movies/popular" | "/tv/popular"
  const m = f.match(/^\/(movies|tv)\/popular$/);
  if (m) {
    const kind = m[1] === "tv" ? "tv" : "movie";
    try {
      const items = await fetchBrowse(providerContext, kind as "movie" | "tv", pg, undefined, undefined, signal);
      return toPosts(items);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on TungTube's own keyless /api/search.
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
    const items = await fetchSearch(providerContext, q, pg, signal);
    return toPosts(items);
  } catch (e) {
    return [];
  }
};
