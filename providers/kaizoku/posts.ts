import { Post, ProviderContext } from "../types";
import { fetchListItems, itemsToPosts } from "./kz";

// All rows come from kaizoku.site's keyless catalog API
// (api.kaizoku.site). List endpoints paginate with ?page=.
export const getPosts = async function ({
  filter,
  page,
  providerContext,
  signal,
}: {
  filter: string;
  page?: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  const f = String(filter || "");
  const pg = String(page && page > 0 ? page : 1);
  try {
    if (f.indexOf("/cat/") === 0) {
      const parts = f.split("/"); // ["", "cat", endpoint, kind]
      const endpoint = parts[2] || "";
      const kind = parts[3] || "";
      if (!endpoint || !kind) return [];
      const items = await fetchListItems(
        providerContext,
        `/api/catalog/${endpoint}`,
        { kind, page: pg, perPage: "20", window: "day" },
        signal,
      );
      return itemsToPosts(items);
    }
    if (f.indexOf("/genre/anime/") === 0) {
      let name = f.slice("/genre/anime/".length);
      try {
        name = decodeURIComponent(name);
      } catch (e) {}
      const items = await fetchListItems(
        providerContext,
        "/api/catalog/discover",
        { kind: "anime", page: pg, genres: name, sort: "TRENDING_DESC" },
        signal,
      );
      return itemsToPosts(items);
    }
    if (f.indexOf("/genre/movie/") === 0 || f.indexOf("/genre/tv/") === 0) {
      const kind = f.indexOf("/genre/movie/") === 0 ? "movie" : "tv";
      const genreId = f.slice(kind === "movie" ? "/genre/movie/".length : "/genre/tv/".length);
      const items = await fetchListItems(
        providerContext,
        "/api/catalog/discover",
        { kind, page: pg, genreId },
        signal,
      );
      return itemsToPosts(items);
    }
    return [];
  } catch (e) {
    return [];
  }
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerContext,
  signal,
}: {
  searchQuery: string;
  page?: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  try {
    const items = await fetchListItems(
      providerContext,
      "/api/catalog/search",
      { q: String(searchQuery || ""), kind: "all", page: String(page && page > 0 ? page : 1) },
      signal,
    );
    return itemsToPosts(items);
  } catch (e) {
    return [];
  }
};
