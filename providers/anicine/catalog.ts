// Home rows and genre filters for AniCine.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/tmdb/trending/movie/week"   -> TMDB proxy path (movies/trending)
//   "/tmdb/discover/tv"           -> TMDB proxy discover
//   "/home/trendingAnime"         -> /api/home section (Shikimori anime)
//   "/genre/action"               -> TMDB genre (movie+tv merged)

export const catalog = [
  { title: "Trending Movies", filter: "/tmdb/trending/movie/week" },
  { title: "Trending TV Shows", filter: "/tmdb/trending/tv/week" },
  { title: "Trending Anime", filter: "/home/trendingAnime" },
  { title: "Currently Airing Anime", filter: "/home/currentlyAiringAnime" },
  { title: "Top Rated Movies", filter: "/tmdb/movie/top_rated" },
  { title: "Top Rated TV Shows", filter: "/tmdb/tv/top_rated" },
  { title: "Popular Movies", filter: "/tmdb/discover/movie" },
  { title: "Popular TV Shows", filter: "/tmdb/discover/tv" },
];

export const genres = [
  { title: "Action", filter: "/genre/action" },
  { title: "Adventure", filter: "/genre/adventure" },
  { title: "Animation", filter: "/genre/animation" },
  { title: "Comedy", filter: "/genre/comedy" },
  { title: "Crime", filter: "/genre/crime" },
  { title: "Documentary", filter: "/genre/documentary" },
  { title: "Drama", filter: "/genre/drama" },
  { title: "Family", filter: "/genre/family" },
  { title: "Fantasy", filter: "/genre/fantasy" },
  { title: "Horror", filter: "/genre/horror" },
  { title: "Mystery", filter: "/genre/mystery" },
  { title: "Romance", filter: "/genre/romance" },
  { title: "Science Fiction", filter: "/genre/science-fiction" },
  { title: "Thriller", filter: "/genre/thriller" },
  { title: "Western", filter: "/genre/western" },
];
