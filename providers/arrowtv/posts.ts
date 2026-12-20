import { Post, ProviderContext } from "../types";
import { CzItem, fetchDiscover, fetchSearch, fetchTrending, itemToPost } from "./cz";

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

function toPosts(items: CzItem[], fallbackType?: string): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const post = itemToPost(item, fallbackType);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

/** Parse "/discover/movie?genre=16&country=KR" style filters. Only allowlisted keys are forwarded. */
function parseDiscoverFilter(filter: string): { type: string; extra: Array<[string, string]> } {
  const [pathPart, queryPart] = String(filter || "").split("?");
  const segments = pathPart.split("/").filter((p) => p.length > 0);
  const type = segments[1] === "tv" ? "tv" : "movie";
  const extra: Array<[string, string]> = [];
  if (queryPart) {
    const allowed = ["genre", "country", "lang", "provider"];
    for (const pair of queryPart.split("&")) {
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq);
      const v = pair.slice(eq + 1);
      if (allowed.indexOf(k) !== -1 && v) {
        let decoded = v;
        try {
          decoded = decodeURIComponent(v);
        } catch (e) {
          // keep raw value
        }
        extra.push([k, decoded]);
      }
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
    if (page && page > 1) return [];
    return toPosts(await fetchTrending(providerContext, signal), "movie");
  }

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("/")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) return toPosts(await fetchDiscover(providerContext, "movie", page, [], signal), "movie");
    const [movies, shows] = await Promise.all([
      fetchDiscover(providerContext, "movie", page, [["genre", ids.movie]], signal).catch(() => [] as CzItem[]),
      fetchDiscover(providerContext, "tv", page, [["genre", ids.tv]], signal).catch(() => [] as CzItem[]),
    ]);
    // Interleave movie/TV so the row mixes both catalogs.
    const merged: CzItem[] = [];
    const max = Math.max(movies.length, shows.length);
    for (let i = 0; i < max; i++) {
      if (movies[i]) merged.push(movies[i]);
      if (shows[i]) merged.push(shows[i]);
    }
    return toPosts(merged);
  }

  const { type, extra } = parseDiscoverFilter(f);
  return toPosts(await fetchDiscover(providerContext, type, page, extra, signal), type);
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
  // The site search API returns a single mixed movie+TV result list
  // (its page/end params are ignored), so only the first page has items.
  if (page && page > 1) return [];
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  return toPosts(await fetchSearch(providerContext, q, signal));
};
