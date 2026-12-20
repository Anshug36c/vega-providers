// Catalog rows for ZXCStream.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"            -> /database/trending/all/week (paginated)
//   "/<movies|tv>/popular" -> /database/discover/<kind> sort popularity.desc
//   "/<movies|tv>/top"     -> /database/discover/<kind> sort vote_average.desc
//   "/<movies|tv>/new"     -> /database/discover/<kind> sort release/air date desc
//   "/genre/<slug>"        -> discover by TMDB genre id (movie+tv merged)

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Popular Movies", filter: "/movies/popular" },
  { title: "Popular TV Shows", filter: "/tv/popular" },
  { title: "Top Rated Movies", filter: "/movies/top" },
  { title: "Top Rated TV Shows", filter: "/tv/top" },
  { title: "Latest Movies", filter: "/movies/new" },
  { title: "Latest TV Shows", filter: "/tv/new" },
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
