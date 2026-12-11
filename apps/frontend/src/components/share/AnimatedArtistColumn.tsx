import { useGSAP } from "@gsap/react";
import type { ArtistInfoResponse } from "@musiccloud/shared";
import { useRef } from "react";
import { ArtistCardShell } from "@/components/artist/ArtistCardShell";
import { ArtistNoticeWell } from "@/components/artist/ArtistNoticeWell";
import { ArtistProfileDesktopCard } from "@/components/artist/ArtistProfileDesktopCard";
import { ArtistTrackListCard } from "@/components/artist/ArtistTrackListCard";
import type {
  ArtistCardLabels,
  ArtistInfoStatus,
  ArtistPanelTrackResolveHandler,
} from "@/components/artist/artistPanelTypes";
import { buildSimilarSwapKey, buildTracksSwapKey } from "@/components/artist/artistSwapKeys";
import { toPopularTrackItems, toSimilarTrackItems } from "@/components/artist/artistTrackItems";
import { EventsCard } from "@/components/artist/EventsCard";
import type { NowPlayingTrack } from "@/components/artist/nowPlayingTrack";
import { artistCopy } from "@/copy/artist";
import { CardSignal } from "@/lib/analytics/umami";
import { animateFlipFrom, type CapturedFlipState, captureFlipState } from "@/lib/motion/flip";

/**
 * How long after mount the column takes its first Flip snapshot, in
 * milliseconds. Long enough to leave the result reveal's frames alone, short
 * enough to be in place before a user can switch tracks.
 */
const MOUNT_SNAPSHOT_DELAY_MS = 300;

interface AnimatedArtistColumnProps {
  /** Latest artist-info payload, or `null` after a failed first load. */
  artistData: ArtistInfoResponse | null;
  /** Load phase of the artist-info fetch; drives both the card content and the flip trigger. */
  artistLoadStatus: ArtistInfoStatus;
  /** `true` while a refetch runs; the cards blur and spin over their previous content. */
  isLoading: boolean;
  /** The four artist-column section titles, supplied by the presentation owner. */
  labels: ArtistCardLabels;
  /** The track the share page's player holds; both track lists mark its row. */
  nowPlaying: NowPlayingTrack | null;
  /** Lifts the "resolve started" moment so the VFD flips to loading in sync with the spinning disc. */
  onArtistResolveStart: () => void;
  /** Resolves a clicked popular/similar track into a new share view. */
  onTrackResolve: ArtistPanelTrackResolveHandler;
  /** ISO 3166-1 alpha-2 region used to localize the events card. */
  userRegion: string;
  /** Column width in px — must match the artist grid track in `DesktopShareLayout`. */
  widthPx: number;
}

/**
 * Desktop artist-info column: the four stacked artist cards (profile, popular
 * tracks, events, similar artists) plus a GSAP Flip that glides them when a
 * refetch changes which cards there are.
 *
 * The column is on screen only with content or after a failed first load
 * (`isArtistColumnShown`), and `TwoColumnResultGrid` fades it in when it
 * joins. A first load therefore never shows here. A refetch (a row click that
 * loads another artist) keeps the previous cards blurred until the new payload
 * arrives, and then cards of a different height replace them, and those that
 * are empty unmount (`return null`).
 *
 * Animation model (same container-flip as `AnimatedPlatformGrid`, minus the
 * mount entrance):
 * - Every status change captures the just-committed layout into a ref and
 *   animates FROM the previous snapshot: persisting cards glide to their new
 *   spots, entering cards fade+scale in, and the column's own height change is
 *   scale-animated. Its layout height changes exactly once at commit, never
 *   per frame (compositor-only, no `height` tween).
 * - The first run only seeds the snapshot and plays no entrance, because the
 *   grid fades the joining column in, and SSR-rendered cards are hydrated in
 *   place. The seed is taken {@link MOUNT_SNAPSHOT_DELAY_MS} after mount,
 *   outside the frames of the reveal, because capturing forces layouts.
 * - Cards unmounted by React (empty sections) cannot be animated out and
 *   simply disappear; the cards below them glide up to close the gap.
 * - Reduced motion: the flip helpers skip every tween, because the DOM already
 *   shows the resolved layout after commit (see `lib/motion/flip.ts`).
 */
export function AnimatedArtistColumn({
  artistData,
  artistLoadStatus,
  isLoading,
  labels,
  nowPlaying,
  onArtistResolveStart,
  onTrackResolve,
  userRegion,
  widthPx,
}: AnimatedArtistColumnProps) {
  const columnRef = useRef<HTMLDivElement>(null);
  const previousFlipStateRef = useRef<CapturedFlipState | null>(null);
  const hasMountedRef = useRef(false);

  useGSAP(
    () => {
      const column = columnRef.current;
      if (!column) return;
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        // The first snapshot only serves as the "before" of a later status
        // change, and taking it forces layouts of the column and every card.
        // It waits until the mount frame, which carries the whole result
        // reveal, is over. A change that comes sooner simply snaps.
        const snapshotTimer = setTimeout(() => {
          previousFlipStateRef.current ??= captureFlipState([column, ...Array.from(column.children)]);
        }, MOUNT_SNAPSHOT_DELAY_MS);
        return () => clearTimeout(snapshotTimer);
      }
      const cards = Array.from(column.children);
      const targets = [column, ...cards];
      const previousState = previousFlipStateRef.current;
      // Capture BEFORE animating: this run's committed layout becomes the
      // "before" of the NEXT reflow, and capturing force-completes any
      // in-flight flip (so measurement stays untransformed). Order is
      // load-bearing — see `captureFlipState` in lib/motion/flip.ts.
      previousFlipStateRef.current = captureFlipState(targets);
      if (previousState) {
        // Only the cards go position:absolute during the flip; the column
        // stays in flow so Flip can lock its layout height while the visual
        // size change is scale-animated (same split as AnimatedPlatformGrid).
        animateFlipFrom(previousState, { targets, absolute: cards });
      }
    },
    { scope: columnRef, dependencies: [artistLoadStatus] },
  );

  return (
    <div ref={columnRef} className="flex flex-col gap-6" style={{ width: `${widthPx}px` }}>
      {artistData === null ? (
        // The column is only on screen without data after a failed first load
        // (see `isArtistColumnShown`). A single notice keeps it from being blank.
        // A failed refetch keeps its last-known data (see `artistReducer`) and
        // stays on the cards path.
        <ArtistCardShell title={labels.popularTracks}>
          <div className="px-3 pt-0 pb-3">
            <ArtistNoticeWell message={artistCopy.error} />
          </div>
        </ArtistCardShell>
      ) : (
        <>
          <ArtistProfileDesktopCard
            title={labels.profile}
            providedBy={labels.profileProvidedBy}
            data={artistData}
            isRefreshing={isLoading}
            status={artistLoadStatus}
          />
          <ArtistTrackListCard
            title={labels.popularTracks}
            items={toPopularTrackItems(artistData)}
            isRefreshing={isLoading}
            swapKey={buildTracksSwapKey(artistData)}
            onTrackResolve={onTrackResolve}
            onResolveStart={onArtistResolveStart}
            nowPlaying={nowPlaying}
          />
          <EventsCard title={labels.events} data={artistData} isRefreshing={isLoading} userRegion={userRegion} />
          <ArtistTrackListCard
            title={labels.similar}
            items={toSimilarTrackItems(artistData)}
            isRefreshing={isLoading}
            swapKey={buildSimilarSwapKey(artistData)}
            cardSignal={CardSignal.SimilarArtist}
            onTrackResolve={onTrackResolve}
            onResolveStart={onArtistResolveStart}
            nowPlaying={nowPlaying}
          />
        </>
      )}
    </div>
  );
}
