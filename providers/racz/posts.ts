import { Post, ProviderContext } from "../types";
import {
  AnimeCard,
  TmdbItem,
  animeCardToPost,
  fetchAnimeFilter,
  fetchAnimeSearch,
  fetchTmdb,
  tmdbItemToPost,
} from "./rz";

// TMDB genre ids differ between movie and TV catalogs for some genres.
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
  for (const item of items) {
    const post = tmdbItemToPost(item, fallbackType);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

function animeToPosts(items: AnimeCard[]): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const post = animeCardToPost(item);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

async function tmdbResults(
  providerContext: ProviderContext,
  path: string,
  params: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<TmdbItem[]> {
  const data = await fetchTmdb(providerContext, path, params, signal);
  return data && Array.isArray(data.results) ? data.results : [];
}

async function discover(
  providerContext: ProviderContext,
  type: string,
  page: number,
  extra: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<TmdbItem[]> {
  return tmdbResults(
    providerContext,
    `/discover/${type}`,
    [["page", String(Math.max(1, page || 1))], ...extra],
    signal,
  );
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

/** Parse "/discover/movie?genre=28" style filters. Only genre is forwarded. */
function parseDiscoverFilter(filter: string): { type: string; extra: Array<[string, string]> } {
  const [pathPart, queryPart] = String(filter || "").split("?");
  const segments = pathPart.split("/").filter((p) => p.length > 0);
  const type = segments[1] === "tv" ? "tv" : "movie";
  const extra: Array<[string, string]> = [];
  if (queryPart) {
    for (const pair of queryPart.split("&")) {
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq);
      const v = pair.slice(eq + 1);
      if (k === "genre" && /^\d+$/.test(v)) extra.push(["with_genres", v]);
    }
  }
  return { type, extra };
}

export const getPosts = async function ({
  filter,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const f = String(filter || "").trim();

  if (f === "/trending") {
    const [movies, shows] = await Promise.all([
      tmdbResults(providerContext, "/trending/movie/week", [["page", String(Math.max(1, page || 1))]], signal).catch(() => [] as TmdbItem[]),
      tmdbResults(providerContext, "/trending/tv/week", [["page", String(Math.max(1, page || 1))]], signal).catch(() => [] as TmdbItem[]),
    ]);
    return toPosts(interleave(movies, shows));
  }

  if (f === "/top/movie" || f === "/top/tv") {
    const type = f === "/top/tv" ? "tv" : "movie";
    return toPosts(
      await discover(
        providerContext,
        type,
        page,
        [
          ["sort_by", "vote_average.desc"],
          ["vote_count.gte", "3000"],
        ],
        signal,
      ),
      type,
    );
  }

  if (f === "/anime") {
    const items = await fetchAnimeFilter(providerContext, "most-viewed", page, signal).catch(
      () => [] as AnimeCard[],
    );
    return animeToPosts(items);
  }

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("/")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) return toPosts(await discover(providerContext, "movie", page, [], signal), "movie");
    const [movies, shows] = await Promise.all([
      discover(providerContext, "movie", page, [["with_genres", ids.movie]], signal).catch(() => [] as TmdbItem[]),
      discover(providerContext, "tv", page, [["with_genres", ids.tv]], signal).catch(() => [] as TmdbItem[]),
    ]);
    // Discover results carry no media_type; tag sources so TV items link
    // as TV instead of defaulting to movie.
    const tag = (items: TmdbItem[], t: string) =>
      items.map((it) => (it.media_type === "movie" || it.media_type === "tv" ? it : { ...it, media_type: t }));
    return toPosts(interleave(tag(movies, "movie"), tag(shows, "tv")));
  }

  const { type, extra } = parseDiscoverFilter(f);
  return toPosts(await discover(providerContext, type, page, extra, signal), type);
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const p = Math.max(1, page || 1);

  // Movies/TV via the TMDB proxy, anime via the vidy.st catalog. Each side
  // is independent: a failure on one doesn't kill the other.
  const [tmdbItems, animeItems] = await Promise.all([
    tmdbResults(
      providerContext,
      "/search/multi",
      [
        ["query", q],
        ["page", String(p)],
        ["include_adult", "false"],
      ],
      signal,
    ).catch(() => [] as TmdbItem[]),
    fetchAnimeSearch(providerContext, q, p, signal).catch(() => [] as AnimeCard[]),
  ]);

  const posts = toPosts(
    tmdbItems.filter(
      (it) => it.media_type === "movie" || it.media_type === "tv",
    ),
  );
  const seen = new Set(posts.map((x) => x.link));
  for (const post of animeToPosts(animeItems)) {
    if (seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
};
