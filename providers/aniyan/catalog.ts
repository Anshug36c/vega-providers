// Home rows and genre filters for Aniyan.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/spotlight"      -> /data/home lists.spotlight
//   "/latest"         -> /data/home lists.latest_episode
//   "/trending"       -> /data/home lists.trending
//   "/top-day"        -> /data/home lists.top_day
//   "/top-week"       -> /data/home lists.top_week
//   "/top-month"      -> /data/home lists.top_month
//   "/updated-sub"    -> /data/home lists.updated_sub
//   "/updated-dub"    -> /data/home lists.updated_dub
//   "/new-added"      -> /data/home lists.new_added
//   "/new-release"    -> /data/home lists.new_release
//   "/just-completed" -> /data/home lists.just_completed
//   "/browse"         -> /data/browse (paginated, page>1 of any row too)
//   "/genre/<slug>"   -> /data/browse?genre=<slug>

export const catalog = [
  { title: "Spotlight", filter: "/spotlight" },
  { title: "Trending Now", filter: "/trending" },
  { title: "Latest Episodes", filter: "/latest" },
  { title: "Top Today", filter: "/top-day" },
  { title: "Top This Week", filter: "/top-week" },
  { title: "Top This Month", filter: "/top-month" },
  { title: "Updated (Sub)", filter: "/updated-sub" },
  { title: "Updated (Dub)", filter: "/updated-dub" },
  { title: "New Added", filter: "/new-added" },
  { title: "New Release", filter: "/new-release" },
  { title: "Just Completed", filter: "/just-completed" },
  { title: "Browse All", filter: "/browse" },
];

// Genre slugs from aniyan.to /data/meta (adult/unknown entries omitted).
export const genres = [
  { title: "Action", filter: "/genre/action" },
  { title: "Adventure", filter: "/genre/adventure" },
  { title: "Avant Garde", filter: "/genre/avant-garde" },
  { title: "Award Winning", filter: "/genre/award-winning" },
  { title: "Comedy", filter: "/genre/comedy" },
  { title: "Demons", filter: "/genre/demons" },
  { title: "Drama", filter: "/genre/drama" },
  { title: "Fantasy", filter: "/genre/fantasy" },
  { title: "Game", filter: "/genre/game" },
  { title: "Historical", filter: "/genre/historical" },
  { title: "Horror", filter: "/genre/horror" },
  { title: "Isekai", filter: "/genre/isekai" },
  { title: "Josei", filter: "/genre/josei" },
  { title: "Kids", filter: "/genre/kids" },
  { title: "Magic", filter: "/genre/magic" },
  { title: "Martial Arts", filter: "/genre/martial-arts" },
  { title: "Mecha", filter: "/genre/mecha" },
  { title: "Military", filter: "/genre/military" },
  { title: "Music", filter: "/genre/music" },
  { title: "Mystery", filter: "/genre/mystery" },
  { title: "Psychological", filter: "/genre/psychological" },
  { title: "Romance", filter: "/genre/romance" },
  { title: "Samurai", filter: "/genre/samurai" },
  { title: "School", filter: "/genre/school" },
  { title: "Sci-Fi", filter: "/genre/sci-fi" },
  { title: "Seinen", filter: "/genre/seinen" },
  { title: "Shoujo", filter: "/genre/shoujo" },
  { title: "Shounen", filter: "/genre/shounen" },
  { title: "Slice of Life", filter: "/genre/slice-of-life" },
  { title: "Space", filter: "/genre/space" },
  { title: "Sports", filter: "/genre/sports" },
  { title: "Super Power", filter: "/genre/super-power" },
  { title: "Supernatural", filter: "/genre/supernatural" },
  { title: "Suspense", filter: "/genre/suspense" },
  { title: "Thriller", filter: "/genre/thriller" },
  { title: "Vampire", filter: "/genre/vampire" },
];
