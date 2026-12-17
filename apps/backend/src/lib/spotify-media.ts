/** Spotify supplies links only. Match media hosts, including their subdomains. */
export const SPOTIFY_MEDIA_DOMAINS = ["scdn.co", "spotifycdn.com", "spotifycdn.net", "spotify.com"] as const;

/**
 * Share a host-anchored expression between PostgreSQL and JavaScript. Historical
 * Spotify source rows can point at borrowed Deezer or Apple clips, so the
 * service column alone cannot identify the audio provider.
 */
export const SPOTIFY_MEDIA_URL_PATTERN =
  "^(https?:)?//([^/?#]*@)?([a-z0-9_-]+[.])*(" +
  SPOTIFY_MEDIA_DOMAINS.map((domain) => domain.replaceAll(".", "[.]")).join("|") +
  ")[.]?(:[0-9]+)?([/?#]|$)";

const spotifyMediaUrl = new RegExp(SPOTIFY_MEDIA_URL_PATTERN, "i");

export function isSpotifyMediaUrl(url: string): boolean {
  return spotifyMediaUrl.test(url);
}
