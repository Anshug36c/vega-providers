import { Post, ProviderContext } from "../types";
import {
  MalItem,
  TmdbItem,
  fetchHome,
  fetchMalSearch,
  fetchTmdb,
  malItemToPost,
  tmdbItemToPost,
} from "./ani";

const GENRE_IDS: Record<string, { movie: string; tv: string }> = {
  action: { movie: "28", tv: "10759" },
  adventure: { movie: "12", tv: "10759" },
  animation: { movie: "16", tv: "16" },
  comedy: { movie: "35", tv: "35" },
  crime: { movie: "80", tv: "80" },
  documentary: { movie: "99", tv: "99" },
  drama: { movie: "18", tv: "18" },
  family: { movie: "10751", tv: "10751" },
  fantasy: { movie: "14", tv: "10765" },
  horror: { movie: "27", tv: "27" },
  mystery: { movie: "9648", tv: "9648" },
  romance: { movie: "10749", tv: "10749" },
  "science-fiction": { movie: "878", tv: "10765" },
  thriller: { movie: "53", tv: "53" },
  western: { movie: "37", tv: "37" },
};

function toPosts(items: TmdbItem[], fallbackType?: string): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    if (!item || item.media_type === "person") continue;
    const post = tmdbItemToPost(item, fallbackType);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

function malToPosts(items: MalItem[]): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items || []) {
    const post = malItemToPost(item);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

export const getPosts = async function ({
  filter,
  page,
  providerContext,
  signal,
}: {
  filter: string;
  page: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  const f = String(filter || "");
  const pg = Math.max(1, page || 1);

  // TMDB proxy rows: "/tmdb/<path...>"
  if (f.indexOf("/tmdb/") === 0) {
    const path = f.slice("/tmdb".length); // keeps leading slash
    const type = path.indexOf("tv") !== -1 && path.indexOf("movie") === -1 ? "tv" : "movie";
    const data = await fetchTmdb(providerContext, path, [["page", String(pg)]], signal);
    const results: TmdbItem[] = Array.isArray(data && data.results) ? data.results : [];
    return toPosts(results, type);
  }

  // /api/home anime sections (single page only)
  if (f.indexOf("/home/") === 0) {
    if (pg > 1) return [];
    const key = f.slice("/home/".length);
    const home = await fetchHome(providerContext, signal);
    const items: MalItem[] = Array.isArray(home && home[key]) ? home[key] : [];
    return malToPosts(items);
  }

  // Genre rows: TMDB discover movie+tv merged
  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("?")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) {
      const data = await fetchTmdb(providerContext, "/discover/movie", [["page", String(pg)]], signal);
      return toPosts(Array.isArray(data.results) ? data.results : [], "movie");
    }
    const [mov, tv] = await Promise.all([
      fetchTmdb(providerContext, "/discover/movie", [["page", String(pg)], ["with_genres", ids.movie]], signal),
      fetchTmdb(providerContext, "/discover/tv", [["page", String(pg)], ["with_genres", ids.tv]], signal),
    ]);
    const movies = toPosts(Array.isArray(mov.results) ? mov.results : [], "movie");
    const shows = toPosts(Array.isArray(tv.results) ? tv.results : [], "tv");
    const seen = new Set<string>(movies.map((p) => p.link));
    return movies.concat(shows.filter((p) => !seen.has(p.link)));
  }

  // Fallback: popular movies
  const data = await fetchTmdb(providerContext, "/discover/movie", [["page", String(pg)]], signal);
  return toPosts(Array.isArray(data.results) ? data.results : [], "movie");
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerContext,
  signal,
}: {
  searchQuery: string;
  page: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const pg = Math.max(1, page || 1);

  const [tmdbData, animeItems] = await Promise.all([
    fetchTmdb(providerContext, "/search/multi", [["query", q], ["page", String(pg)]], signal).catch(() => ({})),
    fetchMalSearch(providerContext, q, pg, 20, signal).catch(() => [] as MalItem[]),
  ]);

  const results: TmdbItem[] = Array.isArray(tmdbData && tmdbData.results) ? tmdbData.results : [];
  const posts = toPosts(results);
  const seen = new Set<string>(posts.map((p) => p.link));
  for (const p of malToPosts(animeItems)) {
    if (!seen.has(p.link)) {
      seen.add(p.link);
      posts.push(p);
    }
  }
  return posts;
};
