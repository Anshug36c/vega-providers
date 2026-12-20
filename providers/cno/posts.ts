import { Post, ProviderContext } from "../types";
import {
  GENRE_IDS,
  Kind,
  cardToPost,
  fetchBrowse,
  fetchHome,
  fetchSearch,
} from "./cn";

// Cno.to's catalog runs on its own keyless /api and paginates on the
// browse/genre rows. The home hero row is a single fixed set.

function toPosts(items: any[]): Post[] {
  const out: Post[] = [];
  for (const item of items || []) {
    const post = cardToPost(item);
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
    const ids = GENRE_IDS[slug];
    if (!ids) return [];
    const [movies, shows] = await Promise.all([
      ids.movie
        ? fetchBrowse(providerContext, "movie", "popular", pg, ids.movie, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
      ids.tv
        ? fetchBrowse(providerContext, "tv", "popular", pg, ids.tv, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
    ]);
    const out: Post[] = [];
    const n = Math.max(movies.length, shows.length);
    for (let i = 0; i < n; i++) {
      const m = movies[i] && cardToPost(movies[i]);
      if (m) out.push(m);
      const t = shows[i] && cardToPost(shows[i]);
      if (t) out.push(t);
    }
    return out;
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

  // "/movies/popular" | "/movies/new" | "/movies/top" | "/movies/box"
  // (and the tv equivalents, minus box)
  const m = f.match(/^\/(movies|tv)\/(popular|new|top|box)$/);
  if (m) {
    const kind: Kind = m[1] === "tv" ? "tv" : "movie";
    try {
      const items = await fetchBrowse(providerContext, kind, m[2], pg, undefined, signal);
      return toPosts(items);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on cno.to's own keyless /api/search?type=all.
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
