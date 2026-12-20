// Home rows and genre filters for ArrowTV.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"                              -> /api/trending (Top-10 movies)
//   "/discover/movie"                        -> /api/discover?type=movie
//   "/discover/tv?genre=16&country=JP"       -> /api/discover?type=tv&genre=16&country=JP (Anime)
//   "/discover/movie?provider=8"             -> /api/discover?type=movie&provider=8 (Netflix movies)
//   "/genre/action"                          -> TMDB genre (movie+tv merged)

export const catalog = [
  { title: "Trending Movies", filter: "/discover/movie" },
  { title: "Popular TV Shows", filter: "/discover/tv" },
  { title: "Top 10 Today", filter: "/trending" },
  { title: "Anime", filter: "/discover/tv?genre=16&country=JP" },
  { title: "Movies on Netflix", filter: "/discover/movie?provider=8" },
  { title: "K-Drama", filter: "/discover/tv?country=KR" },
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
