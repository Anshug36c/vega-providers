// Home rows and genre filters for BasementX.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"                          -> browse movie+tv (popular)
//   "/discover/movie"                    -> browse movie (popular)
//   "/discover/tv"                       -> browse tv (popular)
//   "/discover/movie?genre=28"           -> browse movie with_genres=28
//   "/top/movie" / "/top/tv"             -> browse sort=top (Top rated)
//   "/anime"                             -> browse anime (popular)
//   "/genre/action"                      -> browse genre (movie+tv merged)

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Trending Movies", filter: "/discover/movie" },
  { title: "Trending TV Shows", filter: "/discover/tv" },
  { title: "Top Rated Movies", filter: "/top/movie" },
  { title: "Top Rated TV Shows", filter: "/top/tv" },
  { title: "Popular Anime", filter: "/anime" },
  { title: "Action Movies", filter: "/discover/movie?genre=28" },
  { title: "Animation", filter: "/discover/movie?genre=16" },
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
