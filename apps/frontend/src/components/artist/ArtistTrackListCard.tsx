import { ArtistCardShell } from "@/components/artist/ArtistCardShell";
import { ArtistSectionWell } from "@/components/artist/ArtistSectionWell";
import { ArtistTrackView } from "@/components/artist/ArtistTrackView";
import type { ArtistPanelTrackResolveHandler, ArtistTrackItem } from "@/components/artist/artistPanelTypes";
import type { NowPlayingTrack } from "@/components/artist/nowPlayingTrack";

interface ArtistTrackListCardProps {
  /** Card title, supplied by the presentation owner (never hardcoded here). */
  title: string;
  /** Normalized rows, already extracted + filtered by the owner (the "protocol"). */
  items: ArtistTrackItem[];
  /** Blur + spinner while a refetch runs with the previous content still on screen. */
  isRefreshing: boolean;
  /** `SmoothSwap` identity key for the content (see `artistSwapKeys`). */
  swapKey: string;
  /** Analytics signal forwarded to each row (popular vs. similar). */
  cardSignal?: string;
  /** Resolves a clicked row into a new share view. */
  onTrackResolve?: ArtistPanelTrackResolveHandler;
  /** Called when a clicked row begins resolving. */
  onResolveStart?: () => void;
  /** The track the share page's player holds, forwarded to the list. */
  nowPlaying?: NowPlayingTrack | null;
}

/**
 * The desktop artist-column track card: a titled section card around the shared
 * track list. Shows every item and scrolls within a capped height (no pager).
 * One protocol-driven component for both the artist's own popular tracks and
 * similar-artist tracks. It takes already-normalized {@link items} plus
 * presentation config and only displays; the owner ({@link import("@/components/share/AnimatedArtistColumn").AnimatedArtistColumn})
 * extracts the items from the artist-info payload. Self-hides without rows.
 *
 * @param props - {@link ArtistTrackListCardProps}.
 */
export function ArtistTrackListCard({
  title,
  items,
  isRefreshing,
  swapKey,
  cardSignal,
  onTrackResolve,
  onResolveStart,
  nowPlaying,
}: ArtistTrackListCardProps) {
  if (items.length === 0) return null;

  return (
    <ArtistCardShell title={title} isRefreshing={isRefreshing}>
      <div className="px-3 pt-0 pb-3">
        <ArtistSectionWell hasContent swapKey={swapKey}>
          <ArtistTrackView
            items={items}
            cardSignal={cardSignal}
            onTrackResolve={onTrackResolve}
            onResolveStart={onResolveStart}
            nowPlaying={nowPlaying}
          />
        </ArtistSectionWell>
      </div>
    </ArtistCardShell>
  );
}
