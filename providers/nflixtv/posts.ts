import { Post, ProviderContext } from "../types";
import { TmdbCard, cardToPost, fetchDiscover, fetchSearch, fetchTrending } from "./nf";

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

function toPosts(items: TmdbCard[], fallbackType?: string): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const post = cardToPost(item, fallbackType);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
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
  void providerValue;
  const f = String(filter || "").trim();
  const pg = page && page > 0 ? page : 1;

  if (f.indexOf("/trending") === 0) {
    const seg = f.split("/")[2];
    const type = seg === "movie" || seg === "tv" ? seg : "all";
    return toPosts(
      await fetchTrending(providerContext, type, pg, signal),
      type === "all" ? undefined : type,
    );
  }

  if (f.indexOf("/top/") === 0) {
    const type = f.indexOf("/top/tv") === 0 ? "tv" : "movie";
    return toPosts(
      await fetchDiscover(
        providerContext,
        type,
        pg,
        { sortBy: "vote_average.desc", voteCountGte: "250" },
        signal,
      ),
      type,
    );
  }

  if (f === "/anime") {
    return toPosts(
      await fetchDiscover(providerContext, "tv", pg, { genreId: "16" }, signal),
      "tv",
    );
  }

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("/")[0].split("?")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) {
      return toPosts(await fetchDiscover(providerContext, "movie", pg, {}, signal), "movie");
    }
    const [movies, shows] = await Promise.all([
      fetchDiscover(providerContext, "movie", pg, { genreId: ids.movie }, signal).catch(
        () => [] as TmdbCard[],
      ),
      fetchDiscover(providerContext, "tv", pg, { genreId: ids.tv }, signal).catch(
        () => [] as TmdbCard[],
      ),
    ]);
    // TMDB discover cards carry no media_type; tag by source catalog.
    const taggedMovies = movies.map((c) => ({ ...c, media_type: "movie" }));
    const taggedShows = shows.map((c) => ({ ...c, media_type: "tv" }));
    // Interleave movie/TV so the row mixes both catalogs.
    const merged: TmdbCard[] = [];
    const max = Math.max(taggedMovies.length, taggedShows.length);
    for (let i = 0; i < max; i++) {
      if (taggedMovies[i]) merged.push(taggedMovies[i]);
      if (taggedShows[i]) merged.push(taggedShows[i]);
    }
    return toPosts(merged);
  }

  // "/discover/movie?genre=28&sortBy=popularity.desc" style filters.
  const m = f.match(/^\/discover\/(movie|tv)(?:\?(.*))?$/);
  if (m) {
    const type = m[1];
    const opts: { genreId?: string; sortBy?: string } = {};
    if (m[2]) {
      for (const pair of m[2].split("&")) {
        const eq = pair.indexOf("=");
        if (eq === -1) continue;
        const k = pair.slice(0, eq);
        const v = pair.slice(eq + 1);
        try {
          const dv = decodeURIComponent(v);
          if (k === "genre") opts.genreId = dv;
          else if (k === "sortBy") opts.sortBy = dv;
        } catch (e) {
          // keep raw value out
        }
      }
    }
    return toPosts(await fetchDiscover(providerContext, type, pg, opts, signal), type);
  }

  return toPosts(await fetchDiscover(providerContext, "movie", pg, {}, signal), "movie");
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
  void providerValue;
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const pg = page && page > 0 ? page : 1;
  return toPosts(await fetchSearch(providerContext, q, pg, signal));
};
