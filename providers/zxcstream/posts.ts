import { Post, ProviderContext } from "../types";
import {
  GENRE_IDS,
  Kind,
  cardToPost,
  fetchDiscover,
  fetchSearch,
  fetchTrending,
} from "./zx";

// ZXCStream's catalog runs on its own keyless /database proxy and
// paginates normally on every row.

function toPosts(items: any[], fallback: Kind): Post[] {
  const out: Post[] = [];
  for (const item of items || []) {
    const post = cardToPost(item, fallback);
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
        ? fetchDiscover(providerContext, "movie", { with_genres: String(ids.movie), sort_by: "popularity.desc" }, pg, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
      ids.tv
        ? fetchDiscover(providerContext, "tv", { with_genres: String(ids.tv), sort_by: "popularity.desc" }, pg, signal).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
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

  if (f === "/trending") {
    try {
      const items = await fetchTrending(providerContext, "all", "week", pg, signal);
      return toPosts(items, "movie");
    } catch (e) {
      return [];
    }
  }

  // "/movies/popular" | "/movies/top" | "/movies/new" (and tv equivalents)
  const m = f.match(/^\/(movies|tv)\/(popular|top|new)$/);
  if (m) {
    const kind: Kind = m[1] === "tv" ? "tv" : "movie";
    const mode = m[2];
    const params: Record<string, string> = {};
    if (mode === "popular") {
      params.sort_by = "popularity.desc";
    } else if (mode === "top") {
      params.sort_by = "vote_average.desc";
      params["vote_count.gte"] = "300";
    } else {
      params.sort_by = kind === "tv" ? "first_air_date.desc" : "primary_release_date.desc";
    }
    try {
      const items = await fetchDiscover(providerContext, kind, params, pg, signal);
      return toPosts(items, kind);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on zxcstream.com's own keyless /database/search/multi.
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
    return toPosts(items, "movie");
  } catch (e) {
    return [];
  }
};
