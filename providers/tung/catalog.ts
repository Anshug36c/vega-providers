// Catalog rows for TungTube.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"      -> /api/home hero items (single page)
//   "/movies/popular"-> /api/browse/movie?page=N
//   "/tv/popular"    -> /api/browse/tv?page=N
//   "/anime"         -> /api/browse/{movie,tv}?genre=16&lang=ja merged
//   "/genre/<slug>"  -> /api/browse with TMDB genre id (movie+tv merged)

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Popular Movies", filter: "/movies/popular" },
  { title: "Popular TV Shows", filter: "/tv/popular" },
  { title: "Anime", filter: "/anime" },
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
