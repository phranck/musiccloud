import { getCcRepository, getRepository } from "../../db/index.js";
import { pickArtworkUrl, pickRecordingArtworkUrl } from "../artwork.js";
import type { PreviewContent } from "./render.js";

export interface PreviewSource extends PreviewContent {
  artworkUrl?: string;
}

function recording(kind: "track" | "album", title: string, artist: string, url: string | null): PreviewSource {
  return { kind, title, artist, artworkUrl: pickRecordingArtworkUrl(url ?? undefined) };
}

function portrait(artist: { name: string; imageUrl: string | null }): PreviewSource {
  return { kind: "artist", title: artist.name, artworkUrl: pickArtworkUrl(artist.imageUrl ?? undefined, []) };
}

/** Read the persisted entities directly. A crawler needs neither playback data nor CC enrichment. */
export async function loadPreviewSource(shortId: string): Promise<PreviewSource | null> {
  const repository = await getRepository();
  const cc = await getCcRepository();
  const [track, album, artist, lookup] = await Promise.all([
    repository.loadByShortId(shortId),
    repository.loadAlbumByShortId(shortId),
    repository.loadArtistByShortId(shortId),
    cc.findCcShortId(shortId),
  ]);
  if (track) return recording("track", track.track.title, track.artists.join(", "), track.track.artworkUrl);
  if (album) return recording("album", album.album.title, album.artists.join(", "), album.album.artworkUrl);
  if (artist) return portrait(artist.artist);
  switch (lookup?.kind) {
    case "cc-track": {
      const row = await cc.loadCcTrackByShortId(shortId);
      return row && recording("track", row.title, row.artistName, row.artworkUrl);
    }
    case "cc-album": {
      const row = (await cc.loadCcAlbumByShortId(shortId))?.album;
      return row ? recording("album", row.name, row.artistName, row.artworkUrl) : null;
    }
    case "cc-artist": {
      const row = await cc.loadCcArtistByShortId(shortId);
      return row && portrait(row.artist);
    }
    default:
      return null;
  }
}
