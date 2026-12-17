import { type ArtistEvent, type ArtistProfile, artistProfileProviders } from "@musiccloud/shared";

const providerNames = {
  deezer: "Deezer",
  musicbrainz: "MusicBrainz",
  wikipedia: "Wikipedia",
  bandsintown: "Bandsintown",
  ticketmaster: "Ticketmaster",
} as const;

/** Use a stable order even when the user region changes the event order. */
function credit(subject: string, sources: readonly (keyof typeof providerNames)[]): string {
  const names = [...new Set(sources)].map((source) => providerNames[source]);
  if (!names.length) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
  return `${subject} data provided by ${list}`;
}

export const artistCopy = {
  popularTracks: "Popular Tracks",
  upcomingEvents: "Upcoming Events",
  fanCount: "Fans",
  bioSource: "Wikipedia",
  bioLicense: "CC BY-SA",
  similar: "Similar artists",
  closeInfo: "Close artist info",
  infoTitle: "Artist Info",
  mobileButton: "Artist Info",
  similarArtists: "Similar Artists",
  similarTracks: "Similar Tracks",
  // Only credit events that survived deduplication and the display limit.
  eventsProvidedBy: (events: readonly Pick<ArtistEvent, "source">[]) =>
    credit("Event", events.map((event) => event.source).sort()),

  // A Spotify platform link never identifies a profile source. Jamendo shares
  // have their own override because their fields come from a single provider.
  profileProvidedBy: (profile: ArtistProfile | null) =>
    profile ? credit("Artist", artistProfileProviders(profile)) : "",
  profileProvidedByJamendo: "Artist data provided by Jamendo",
  empty: "No artist details available.",
  error: "Artist data could not be loaded.",
  statusLoading: "ARTIST DATA LOADING...",
  statusReady: "ARTIST DATA READY",
  statusEmpty: "ARTIST DATA EMPTY",
  statusError: (code: string) => `ARTIST DATA ERROR ${code}`,
  statusResolveError: "RESOLVE ERROR",
} as const;
