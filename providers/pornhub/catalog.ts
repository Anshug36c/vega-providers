// Catalog rows for Pornhub.com.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/latest"        -> /video (default listing order)
//   "/popular"       -> /video?o=mv (most viewed)
//   "/toprated"      -> /video?o=tr (top rated)
//   "/genre/<c-id>"  -> /video?c=<id> (category listing)

export const catalog = [
  { title: "Latest Videos", filter: "/latest" },
  { title: "Most Viewed", filter: "/popular" },
  { title: "Top Rated", filter: "/toprated" },
];

export const genres = [
  { title: "Masturbation", filter: "/genre/22" },
  { title: "Amateur", filter: "/genre/3" },
  { title: "Anal", filter: "/genre/35" },
  { title: "Asian", filter: "/genre/1" },
  { title: "Blowjob", filter: "/genre/13" },
  { title: "Creampie", filter: "/genre/15" },
  { title: "Hardcore", filter: "/genre/21" },
  { title: "Interracial", filter: "/genre/25" },
  { title: "Japanese", filter: "/genre/111" },
  { title: "Latina", filter: "/genre/26" },
  { title: "Lesbian", filter: "/genre/27" },
  { title: "MILF", filter: "/genre/29" },
  { title: "Big Tits", filter: "/genre/8" },
  { title: "Big Ass", filter: "/genre/4" },
  { title: "Solo Female", filter: "/genre/492" },
];
