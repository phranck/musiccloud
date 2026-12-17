# Artist Composition Architecture

## What this is

`apps/backend/src/services/artist-composition/` builds one artist record out of several sources: Deezer, MusicBrainz and Wikipedia. A mapper in `services/artist-info.ts` turns that record into the public `ArtistProfile` shape from `@musiccloud/shared`.

Deezer identifies the artist. A failure at MusicBrainz or Wikipedia leaves the other fields available. Spotify provides no profile data or pictures.

## The pieces

```text
artist-composition/
├── types.ts        # CanonicalArtist and ArtistPartial (with its __source tag)
├── strategy.ts     # ARTIST_MERGE_STRATEGY: the source order per field
├── merge.ts        # mergeArtistPartials
└── sources/
    ├── deezer-source.ts        # picture, fans, top tracks, similar artists, found by name
    ├── musicbrainz-source.ts   # genres, found through the Deezer artist's Wikidata item
    └── wikipedia-source.ts     # biography, found through the Deezer artist's Wikidata item
```

### types.ts

`CanonicalArtist` holds every field the composition knows. The shapes each source answers with stay in `services/plugins/<source>/` and never reach the composition.

`ArtistPartial` is `Partial<CanonicalArtist>` with a `__source` tag, which the merge reads. A source sets only the fields it knows.

### strategy.ts

`ARTIST_MERGE_STRATEGY` lists, per field, the sources to try in order. An empty list means the field does not come from a source, as `name` does, which the caller sets.

| Field | Sources, preferred first |
|---|---|
| `imageUrl` | Deezer |
| `genres` | MusicBrainz |
| `followers` | Deezer |
| `bioSummary`, `bioUrl` | Wikipedia |
| `similarArtists` | Deezer |
| `topTracks` | Deezer |

### merge.ts

`mergeArtistPartials(partials, strategy, name)` returns the `CanonicalArtist`. For each field it takes the value of the first source in the list whose partial has one. `null`, `undefined` and an empty array count as missing, so the next source gets its turn.

Each commercial profile field has one source in `ARTIST_PROFILE_FIELD_SOURCES` in `@musiccloud/shared`. The backend and artist card both use `artistProfileProviders(profile)` to credit populated fields. This also applies after a partial refresh. Adding a second source for a field would require storing and exposing the actual winner.

Profiles with historical Spotify or Last.fm credits, unknown provenance, or a Spotify image must be fetched again before display. The same check prevents an incomplete refresh from copying these values. The separate permanent image cache uses only Deezer pictures and replaces retired sources on a successful lookup.

### sources/

A source returns its `ArtistPartial`, or `null` when it knows nothing about the artist. It throws when a request failed, so the caller can tell an outage apart from an artist the source does not know.

## How the profile is composed

`fetchArtistProfileSnapshot` in `services/artist-info.ts` asks Deezer by artist name. The other two sources follow the Deezer artist, so the genres and the biography describe the artist whose picture and songs the profile shows, and not another artist of the same name.

1. Deezer answers with its artist id.
2. `findWikidataArtistItem` searches Wikidata for the item that records this Deezer artist id (`haswbstatement:P2722=<id>`).
3. The MusicBrainz source reads the item's MusicBrainz artist id (`P434`) and looks up the artist's genres with `/ws/2/artist/<mbid>?inc=genres`.
4. The Wikipedia source reads the item's English Wikipedia article and takes the first paragraph of its introduction as the biography. `bioUrl` is the article address.

Wikipedia's text is licensed CC BY-SA. Every place that shows `bioSummary` from a profile with a `bioUrl` links the article and names the license.

An artist without a Wikidata item for its Deezer id, or without an English article, has no biography. An artist Deezer does not know has neither biography nor MusicBrainz genres.

## When a source fails

`settleSources` waits for all sources and names the ones that failed. A failed source makes a profile incomplete only when it leaves a field empty that it supplies. The snapshot lists those fields as `unansweredFields`. If MusicBrainz fails, the genres remain unanswered even when Deezer and Wikipedia succeed.

`services/artist-info-cache.ts` stores every fetch with its time and with a flag that says whether it is complete (`profile_complete`, `tracks_complete` and `events_complete` in `artist_cache`). A complete section is fetched again after its TTL, an incomplete one after 15 minutes.

Before an incomplete profile is stored, `fillUnansweredProfileFields` gives each unanswered field the value the stored profile has for it. Every other field takes the fetched value, because its sources answered. An incomplete top-track or event list keeps the stored list when that one has entries. A failing source therefore neither empties what an earlier fetch found nor holds back what the other sources found now.

`fetchArtistTopTracks` reads the Deezer partial alone. A cold artist column fetches the profile and the top tracks at once, and both share one running Deezer fetch per artist name.

`fetchArtistEvents` does not use the composition. Tour dates are merged by date and city, not by source priority.

## Requests to Wikidata and Wikipedia

`services/plugins/wikidata/artist-item.ts` and `services/plugins/wikipedia/article-intro.ts` send the contact `User-Agent` from `lib/infra/contact-user-agent.ts`, the one MusicBrainz receives. It reads `MUSICBRAINZ_CONTACT`.

A cold artist column waits for the profile, so each Wikidata request gives up after 3 seconds.

## Adding a source

1. Register the source in `ARTIST_PROFILE_PROVIDERS` and map its fields in `ARTIST_PROFILE_FIELD_SOURCES` in `packages/shared/src/artist-profile-cache.ts`.
2. Put the requests into `services/plugins/<source>/`.
3. Create `services/artist-composition/sources/<source>-source.ts`, which returns a partial tagged with the source.
4. Use the shared mapping in `ARTIST_MERGE_STRATEGY` for the fields it supplies.
5. Add the source to the list `fetchArtistProfileSnapshot` passes to `settleSources`.

`merge.ts` does not change.

## Tests

- `__tests__/artist-composition/merge.test.ts` covers priority, fallback and what counts as missing.
- `__tests__/artist-composition/<source>-source.test.ts` and the tests beside each plugin cover one source with mocked HTTP.
- `__tests__/artist-info.test.ts` covers the profile and the top tracks with all sources mocked, including the outage paths.

The mocks route by URL, because the sources run in parallel and the order of their requests is not fixed.
