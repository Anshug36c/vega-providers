// Home-screen rows and genre filters for the Internet Archive provider.
//
// The `filter` string is opaque to the Vega app: getPosts receives it
// verbatim. Convention used here: "<IA Lucene query>||<sort>" where the
// sort is an archive.org advancedsearch sort (e.g. "downloads desc").
// Queries are restricted to mediatype:(movies) so every row is playable
// video, and anchored to curated collections (feature_films etc.) because
// a bare mediatype search returns millions of test uploads.

export const catalog = [
  {
    title: "Popular Feature Films",
    filter: "mediatype:(movies) AND collection:(feature_films)||downloads desc",
  },
  {
    title: "Animation & Cartoons",
    filter: "mediatype:(movies) AND collection:(animationandcartoons)||downloads desc",
  },
  {
    title: "Sci-Fi & Horror",
    filter: "mediatype:(movies) AND collection:(SciFi_Horror)||downloads desc",
  },
  {
    title: "Comedy Classics",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("comedy")||downloads desc',
  },
  {
    title: "Prelinger Archive",
    filter: "mediatype:(movies) AND collection:(prelinger)||downloads desc",
  },
  {
    title: "Recently Added",
    filter: "mediatype:(movies) AND collection:(feature_films)||addeddate desc",
  },
];

export const genres = [
  {
    title: "Action",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("action")||downloads desc',
  },
  {
    title: "Comedy",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("comedy")||downloads desc',
  },
  {
    title: "Drama",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("drama")||downloads desc',
  },
  {
    title: "Horror",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("horror")||downloads desc',
  },
  {
    title: "Mystery",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("mystery")||downloads desc',
  },
  {
    title: "Romance",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("romance")||downloads desc',
  },
  {
    title: "Science Fiction",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("science fiction")||downloads desc',
  },
  {
    title: "Western",
    filter: 'mediatype:(movies) AND collection:(feature_films) AND subject:("western")||downloads desc',
  },
];
