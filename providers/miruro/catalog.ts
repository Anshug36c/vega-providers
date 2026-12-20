// Home rows and genre filters for Miruro (AniList-backed).
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"        -> AniList TRENDING_DESC
//   "/popular"         -> AniList POPULARITY_DESC
//   "/top-rated"       -> AniList SCORE_DESC
//   "/recent"          -> AniList START_DATE_DESC (RELEASING)
//   "/movies"          -> AniList format MOVIE, POPULARITY_DESC
//   "/browse"          -> AniList POPULARITY_DESC (paginated)
//   "/genre/<Name>"    -> AniList genre filter (exact AniList genre names)

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Most Popular", filter: "/popular" },
  { title: "Top Rated", filter: "/top-rated" },
  { title: "Recently Aired", filter: "/recent" },
  { title: "Anime Movies", filter: "/movies" },
  { title: "Browse All", filter: "/browse" },
];

// AniList genre names (exact strings AniList expects).
export const genres = [
  { title: "Action", filter: "/genre/Action" },
  { title: "Adventure", filter: "/genre/Adventure" },
  { title: "Avant Garde", filter: "/genre/Avant Garde" },
  { title: "Award Winning", filter: "/genre/Award Winning" },
  { title: "Comedy", filter: "/genre/Comedy" },
  { title: "Drama", filter: "/genre/Drama" },
  { title: "Fantasy", filter: "/genre/Fantasy" },
  { title: "Horror", filter: "/genre/Horror" },
  { title: "Mahou Shoujo", filter: "/genre/Mahou Shoujo" },
  { title: "Mecha", filter: "/genre/Mecha" },
  { title: "Music", filter: "/genre/Music" },
  { title: "Mystery", filter: "/genre/Mystery" },
  { title: "Psychological", filter: "/genre/Psychological" },
  { title: "Romance", filter: "/genre/Romance" },
  { title: "Sci-Fi", filter: "/genre/Sci-Fi" },
  { title: "Slice of Life", filter: "/genre/Slice of Life" },
  { title: "Sports", filter: "/genre/Sports" },
  { title: "Supernatural", filter: "/genre/Supernatural" },
  { title: "Thriller", filter: "/genre/Thriller" },
];
