import { beforeEach, describe, expect, it, vi } from "vitest";

// Mocks ----------------------------------------------------------------------

vi.mock("../lib/infra/token-manager.js", () => ({
  TokenManager: class {
    isConfigured() {
      return true;
    }
    async getAccessToken() {
      return "test-token";
    }
  },
}));

vi.mock("../services/artist-images.js", () => ({
  cacheArtistImage: vi.fn().mockResolvedValue(undefined),
}));

// The request gate has its own tests in `musicbrainz.test.ts`.
vi.mock("../services/plugins/musicbrainz/rate-limit.js", () => ({
  acquireMusicBrainzSlot: () => Promise.resolve(),
}));

const fetchWithTimeoutMock = vi.fn();
vi.mock("../lib/infra/fetch.js", () => ({
  fetchWithTimeout: (url: string, init?: RequestInit, timeoutMs?: number) => fetchWithTimeoutMock(url, init, timeoutMs),
}));

import { fetchArtistProfile, fetchArtistProfileSnapshot, fetchArtistTopTracks } from "../services/artist-info";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    headers: new Headers(),
  } as unknown as Response;
}

// Canonical fixtures used by the URL-routed mock dispatcher below.

const SPOTIFY_HIT = {
  artists: {
    items: [
      {
        id: "4tZwfgrHOc3mvqYlEYSvVi",
        name: "Daft Punk",
        genres: ["synth-pop", "new wave"],
        images: [{ url: "https://i.scdn.co/image/abc.jpg", width: 640, height: 640 }],
      },
    ],
  },
};

/** Spotify's search answer as it is sent today, without genres. */
const SPOTIFY_HIT_WITHOUT_GENRES = {
  artists: { items: [{ ...SPOTIFY_HIT.artists.items[0], genres: undefined }] },
};

const DEEZER_SEARCH_HIT = {
  data: [
    {
      id: 27,
      name: "Daft Punk",
      picture_xl: "https://e-cdns-images.dzcdn.net/images/artist/abc/1000x1000.jpg",
    },
  ],
};

const DEEZER_FANS = { id: 27, nb_fan: 9123456 };

const DEEZER_TOP_TRACKS = {
  data: [
    {
      title: "One More Time",
      duration: 320,
      link: "https://www.deezer.com/track/1",
      album: { title: "Discovery", cover_medium: "https://cdn/cover.jpg" },
      artist: { name: "Daft Punk" },
    },
  ],
};

const DEEZER_RELATED = { data: [{ name: "Justice" }, { name: "Cassius" }], total: 2 };

const MUSICBRAINZ_ID = "056e4f3e-d505-4dad-8ec1-d04f521cbb56";

const MUSICBRAINZ_LOOKUP = {
  id: MUSICBRAINZ_ID,
  name: "Daft Punk",
  genres: [
    { name: "house", count: 20 },
    { name: "electronic", count: 30 },
  ],
};

const WIKIPEDIA_URL = "https://en.wikipedia.org/wiki/Daft_Punk";

const WIKIDATA_ITEM_ID = "Q185828";

/** Wikidata's search answer naming the item of the Deezer artist. */
const WIKIDATA_ITEM = { query: { search: [{ ns: 0, title: WIKIDATA_ITEM_ID }] } };

/** Wikidata's search answer when no item records the Deezer artist id. */
const WIKIDATA_NO_ITEM = { query: { search: [] } };

/** The item's English Wikipedia article. */
const WIKIDATA_ARTICLE = {
  entities: {
    [WIKIDATA_ITEM_ID]: { sitelinks: { enwiki: { site: "enwiki", title: "Daft Punk", url: WIKIPEDIA_URL } } },
  },
  success: 1,
};

/** The item without an English Wikipedia article. */
const WIKIDATA_NO_ARTICLE = { entities: { [WIKIDATA_ITEM_ID]: { sitelinks: [] } }, success: 1 };

/** The item's MusicBrainz artist id. */
const WIKIDATA_MUSICBRAINZ_CLAIM = {
  claims: { P434: [{ mainsnak: { datavalue: { value: MUSICBRAINZ_ID, type: "string" } } }] },
};

const WIKIPEDIA_BIO = "Daft Punk were a French electronic music duo formed in 1993 in Paris.";

const WIKIPEDIA_EXTRACT = {
  query: { pages: [{ title: "Daft Punk", extract: `${WIKIPEDIA_BIO}\nThey achieved popularity in the late 1990s.` }] },
};

// Dispatcher ----------------------------------------------------------------

interface RouteOptions {
  spotify?: unknown | "throw" | "404";
  deezerSearch?: unknown;
  deezerFans?: unknown;
  deezerTopTracks?: unknown;
  deezerRelated?: unknown;
  wikidataItem?: unknown | "fail";
  wikidataArticle?: unknown;
  musicBrainz?: unknown | "fail";
  wikipedia?: unknown | "fail";
}

function route(opts: RouteOptions): void {
  fetchWithTimeoutMock.mockImplementation(async (url: string) => {
    if (url.includes("api.spotify.com")) {
      if (opts.spotify === "throw") throw new Error("spotify down");
      if (opts.spotify === "404") return jsonResponse({}, 404);
      return jsonResponse(opts.spotify ?? { artists: { items: [] } });
    }
    if (url.includes("api.deezer.com/search/artist")) {
      return jsonResponse(opts.deezerSearch ?? { data: [] });
    }
    if (url.includes("api.deezer.com/artist/") && url.includes("/top")) {
      return jsonResponse(opts.deezerTopTracks ?? { data: [] });
    }
    if (url.includes("api.deezer.com/artist/") && url.includes("/related")) {
      return jsonResponse(opts.deezerRelated ?? { data: [], total: 0 });
    }
    if (url.includes("api.deezer.com/artist/")) {
      return jsonResponse(opts.deezerFans ?? { id: 0 });
    }
    if (url.includes("wikidata.org/w/api.php") && url.includes("list=search")) {
      if (opts.wikidataItem === "fail") return jsonResponse({}, 500);
      return jsonResponse(opts.wikidataItem ?? WIKIDATA_NO_ITEM);
    }
    if (url.includes("wikidata.org/w/api.php") && url.includes("action=wbgetentities")) {
      return jsonResponse(opts.wikidataArticle ?? WIKIDATA_ARTICLE);
    }
    if (url.includes("wikidata.org/w/api.php") && url.includes("action=wbgetclaims")) {
      return jsonResponse(WIKIDATA_MUSICBRAINZ_CLAIM);
    }
    if (url.includes("musicbrainz.org/ws/2/artist/")) {
      if (opts.musicBrainz === "fail") return jsonResponse({ error: "server error" }, 500);
      return jsonResponse(opts.musicBrainz ?? MUSICBRAINZ_LOOKUP);
    }
    if (url.includes("en.wikipedia.org/w/api.php")) {
      if (opts.wikipedia === "fail") return jsonResponse({}, 500);
      return jsonResponse(opts.wikipedia ?? WIKIPEDIA_EXTRACT);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

/** Every source answering with what it knows about Daft Punk. */
const ALL_SOURCES: RouteOptions = {
  spotify: SPOTIFY_HIT,
  deezerSearch: DEEZER_SEARCH_HIT,
  deezerFans: DEEZER_FANS,
  deezerTopTracks: DEEZER_TOP_TRACKS,
  deezerRelated: DEEZER_RELATED,
  wikidataItem: WIKIDATA_ITEM,
};

beforeEach(() => {
  vi.clearAllMocks();
});

// Tests ---------------------------------------------------------------------

describe("fetchArtistProfile", () => {
  it("returns a fully populated profile when every source answers", async () => {
    route(ALL_SOURCES);

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile).toEqual({
      imageUrl: DEEZER_SEARCH_HIT.data[0].picture_xl, // Deezer wins per strategy
      genres: ["synth-pop", "new wave"], // Spotify primary
      popularity: null,
      followers: 9123456, // Deezer nb_fan
      bioSummary: WIKIPEDIA_BIO,
      bioUrl: WIKIPEDIA_URL,
      scrobbles: null,
      similarArtists: ["Justice", "Cassius"],
    });
  });

  it("takes the genres from MusicBrainz, most voted first, when Spotify sends none", async () => {
    route({ ...ALL_SOURCES, spotify: SPOTIFY_HIT_WITHOUT_GENRES });

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile?.genres).toEqual(["electronic", "house"]);
  });

  it("keeps five similar artists so the shared card can show a four-and-a-half-row viewport", async () => {
    route({
      ...ALL_SOURCES,
      deezerRelated: { data: ["One", "Two", "Three", "Four", "Five", "Six"].map((name) => ({ name })) },
    });

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile?.similarArtists).toEqual(["One", "Two", "Three", "Four", "Five"]);
  });

  it("stays non-null when Spotify throws and the other sources supply the profile", async () => {
    route({ ...ALL_SOURCES, spotify: "throw" });

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile?.imageUrl).toBe(DEEZER_SEARCH_HIT.data[0].picture_xl);
    expect(profile?.genres).toEqual(["electronic", "house"]);
    expect(profile?.followers).toBe(9123456);
    expect(profile?.bioSummary).toBe(WIKIPEDIA_BIO);
  });

  it("returns a profile with picture and genres when only Spotify knows the artist", async () => {
    route({ spotify: SPOTIFY_HIT });

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile?.imageUrl).toBe("https://i.scdn.co/image/abc.jpg");
    expect(profile?.genres).toEqual(["synth-pop", "new wave"]);
    expect(profile?.followers).toBeNull();
    expect(profile?.bioSummary).toBeNull();
    expect(profile?.bioUrl).toBeNull();
  });

  it("has no biography when Wikidata records no English article", async () => {
    route({ ...ALL_SOURCES, spotify: SPOTIFY_HIT_WITHOUT_GENRES, wikidataArticle: WIKIDATA_NO_ARTICLE });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.genres).toEqual(["electronic", "house"]);
    expect(value?.profile.bioSummary).toBeNull();
    expect(value?.profile.bioUrl).toBeNull();
    expect(complete).toBe(true);
  });

  it("has neither genres nor biography when Wikidata does not know the Deezer artist", async () => {
    route({ ...ALL_SOURCES, spotify: SPOTIFY_HIT_WITHOUT_GENRES, wikidataItem: WIKIDATA_NO_ITEM });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");
    const urls = fetchWithTimeoutMock.mock.calls.map(([url]) => String(url));

    expect(value?.profile.genres).toEqual([]);
    expect(value?.profile.bioSummary).toBeNull();
    expect(value?.providers).toEqual(["deezer"]);
    expect(urls.some((url) => url.includes("musicbrainz.org/ws/") || url.includes("en.wikipedia.org/w/api.php"))).toBe(
      false,
    );
    expect(complete).toBe(true);
  });

  it("asks Wikidata for the artist Deezer found", async () => {
    route(ALL_SOURCES);

    await fetchArtistProfileSnapshot("Daft Punk");

    const searchUrl = fetchWithTimeoutMock.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes("wikidata.org/w/api.php") && url.includes("list=search"));
    const search = new URL(searchUrl ?? "").searchParams.get("srsearch");
    expect(search).toBe(`haswbstatement:P2722=${DEEZER_SEARCH_HIT.data[0].id}`);
  });

  it("returns null when no source produces any data", async () => {
    route({});

    expect(await fetchArtistProfile("Nobody")).toBeNull();
  });

  it("does not include spotifyId in the response shape", async () => {
    route({ spotify: SPOTIFY_HIT });

    const profile = await fetchArtistProfile("Daft Punk");

    expect(profile as Record<string, unknown> | null).not.toHaveProperty("spotifyId");
  });
});

describe("fetchArtistTopTracks", () => {
  it("returns Deezer top tracks when Deezer has data", async () => {
    route(ALL_SOURCES);

    const { value: tracks, complete } = await fetchArtistTopTracks("Daft Punk");

    expect(tracks).toHaveLength(1);
    expect(tracks[0].title).toBe("One More Time");
    expect(tracks[0].artworkUrl).toBe("https://cdn/cover.jpg");
    expect(complete).toBe(true);
  });

  it("returns an empty list when Deezer does not know the artist", async () => {
    route({});

    const { value: tracks, complete } = await fetchArtistTopTracks("Nobody");

    expect(tracks).toEqual([]);
    expect(complete).toBe(true);
  });

  it("asks only Deezer", async () => {
    route(ALL_SOURCES);

    await fetchArtistTopTracks("Daft Punk");

    const urls = fetchWithTimeoutMock.mock.calls.map(([url]) => String(url));
    expect(urls.every((url) => url.includes("api.deezer.com"))).toBe(true);
  });
});

describe("sources that fail", () => {
  it("reports a profile as complete when other sources supplied the fields of the failed one", async () => {
    route({ ...ALL_SOURCES, spotify: "throw" });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.imageUrl).toBe(DEEZER_SEARCH_HIT.data[0].picture_xl);
    expect(value?.profile.genres).toEqual(["electronic", "house"]);
    expect(value?.unansweredFields).toEqual([]);
    expect(complete).toBe(true);
  });

  it("reports a profile as incomplete when a failed source left a field empty", async () => {
    route({ ...ALL_SOURCES, spotify: "throw", musicBrainz: { ...MUSICBRAINZ_LOOKUP, genres: [] } });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.followers).toBe(DEEZER_FANS.nb_fan);
    expect(value?.profile.genres).toEqual([]);
    expect(value?.unansweredFields).toEqual(["genres"]);
    expect(complete).toBe(false);
  });

  it("reports a profile as complete when a source answered that it knows nothing", async () => {
    route({ deezerSearch: DEEZER_SEARCH_HIT, deezerFans: DEEZER_FANS });

    const { complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(complete).toBe(true);
  });

  it("keeps the genres and reports the profile as incomplete when Wikipedia fails", async () => {
    route({ ...ALL_SOURCES, spotify: SPOTIFY_HIT_WITHOUT_GENRES, wikipedia: "fail" });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.genres).toEqual(["electronic", "house"]);
    expect(value?.profile.bioSummary).toBeNull();
    expect(value?.providers).toEqual(["deezer", "musicbrainz"]);
    expect(value?.unansweredFields).toEqual(["bioSummary"]);
    expect(complete).toBe(false);
  });

  it("keeps the biography and reports the profile as incomplete when MusicBrainz fails", async () => {
    route({ ...ALL_SOURCES, spotify: SPOTIFY_HIT_WITHOUT_GENRES, musicBrainz: "fail" });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.genres).toEqual([]);
    expect(value?.profile.bioSummary).toBe(WIKIPEDIA_BIO);
    expect(value?.unansweredFields).toEqual(["genres"]);
    expect(complete).toBe(false);
  });

  it("reports the profile as incomplete when Wikidata fails", async () => {
    route({ ...ALL_SOURCES, wikidataItem: "fail" });

    const { value, complete } = await fetchArtistProfileSnapshot("Daft Punk");

    expect(value?.profile.followers).toBe(DEEZER_FANS.nb_fan);
    expect(value?.profile.bioSummary).toBeNull();
    expect(value?.unansweredFields).toEqual(["bioSummary"]);
    expect(complete).toBe(false);
  });

  it("reports top tracks as incomplete when Deezer fails", async () => {
    route({ deezerSearch: DEEZER_SEARCH_HIT, deezerFans: { error: { code: 4, message: "Quota limit exceeded" } } });

    const { value, complete } = await fetchArtistTopTracks("Daft Punk");

    expect(value).toEqual([]);
    expect(complete).toBe(false);
  });

  it("asks Deezer once when profile and top tracks are fetched together", async () => {
    route(ALL_SOURCES);

    await Promise.all([fetchArtistProfileSnapshot("Daft Punk"), fetchArtistTopTracks("Daft Punk")]);

    const urls = fetchWithTimeoutMock.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("api.deezer.com/search/artist"))).toHaveLength(1);
  });
});
