// Catalog rows for PornKai.com.
//
// Filters are opaque to the Vega app; posts.ts interprets them
// (all served by GET /api?method=search):
//   "/recent"        -> sort=recent
//   "/popular"       -> sort=popular
//   "/genre/<slug>"  -> query=<slug> (site categories are searches)

export const catalog = [
  { title: "Latest Videos", filter: "/recent" },
  { title: "Popular Videos", filter: "/popular" },
];

export const genres = [
  { title: "Masturbation", filter: "/genre/masturbation" },
  { title: "Amateur", filter: "/genre/amateur" },
  { title: "Big Ass", filter: "/genre/big-ass" },
  { title: "Natural", filter: "/genre/natural" },
  { title: "Casting", filter: "/genre/casting" },
  { title: "Beauty", filter: "/genre/beauty" },
  { title: "Orgasm", filter: "/genre/orgasm" },
  { title: "Anal", filter: "/genre/anal" },
  { title: "Threesome", filter: "/genre/threesome" },
  { title: "Japanese", filter: "/genre/japanese" },
  { title: "Hentai", filter: "/genre/hentai" },
  { title: "Blowjob", filter: "/genre/blowjob" },
  { title: "Erotic", filter: "/genre/erotic" },
  { title: "Kissing", filter: "/genre/kissing" },
  { title: "Babe", filter: "/genre/babe" },
];
