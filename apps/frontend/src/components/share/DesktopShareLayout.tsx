import type { ArtistInfoResponse } from "@musiccloud/shared";
import { isArtistColumnShown } from "@/components/artist/artistInfoContent";
import type {
  ArtistCardLabels,
  ArtistInfoStatus,
  ArtistPanelTrackResolveHandler,
} from "@/components/artist/artistPanelTypes";
import type { NowPlayingTrack } from "@/components/artist/nowPlayingTrack";
import type { AudioStatus } from "@/components/audio/AudioStatus";
import { CcInfoCard } from "@/components/cards/CcInfoCard";
import { MediaSummaryCard } from "@/components/cards/MediaSummaryCard";
import { ServicesCard } from "@/components/cards/ServicesCard";
import { AnimatedArtistColumn } from "@/components/share/AnimatedArtistColumn";
import type { ShareMediaView } from "@/components/share/ShareMediaView.types";
import { TwoColumnResultGrid } from "@/components/share/TwoColumnResultGrid";
import { ARTIST_W, MEDIA_W } from "@/components/share/twoColumnGeometry";
import type { MediaCardContentConfiguration } from "@/lib/types/media-card";

/** Props for {@link DesktopShareLayout}. */
export interface DesktopShareLayoutProps {
  /** Whether entry animations are enabled. */
  animated: boolean;
  /** Loaded artist-column data, or `null` while none is available. */
  artistData: ArtistInfoResponse | null;
  /** Current artist-info load phase. */
  artistLoadStatus: ArtistInfoStatus;
  /** Media-card content configuration (enriched with the VFD status line). */
  config: MediaCardContentConfiguration;
  /** Whether the artist column is in its loading phase. */
  isLoading: boolean;
  /** Section titles for the artist column. */
  labels: ArtistCardLabels;
  /** Accessible name for the clickable cover/turntable media surface. */
  mediaViewToggleLabel: string;
  /** The track the preview player holds, marked in the artist column's track lists. */
  nowPlaying: NowPlayingTrack | null;
  /** Called when a popular/similar row begins resolving (spinning-disc moment). */
  onArtistResolveStart: () => void;
  /** Toggles between the cover and turntable media views. */
  onMediaViewToggle: () => void;
  /** Reports a synchronous play-button intent to the owner. */
  onUserPlaybackIntent?: () => void;
  /** Reports the media-card preview player's status to the owner. */
  onPreviewStatusChange: (status: AudioStatus | null) => void;
  /** Resolves a clicked artist-panel track row. */
  onTrackResolve: ArtistPanelTrackResolveHandler;
  /** Current preview playback status, forwarded to the media visual stage. */
  previewStatus: AudioStatus | null;
  /** Current cover/turntable visual mode. */
  shareMediaView: ShareMediaView;
  /** Listener region used to localize artist-column data. */
  userRegion: string;
}

/**
 * Desktop/tablet share layout: a two-column result grid with the media summary
 * card, the services card and, for a Creative Commons track, the CC card on the
 * left, and the animated artist column on the right. The artist column joins
 * only once there is something to show (see {@link isArtistColumnShown}), and
 * until then the left column stands alone, centered.
 *
 * Rendered only on wide viewports (the grid's responsive container handles the
 * breakpoint); the mobile counterpart is {@link MobileShareLayout}.
 *
 * @param props - {@link DesktopShareLayoutProps}.
 */
export function DesktopShareLayout({
  animated,
  artistData,
  artistLoadStatus,
  config,
  isLoading,
  labels,
  mediaViewToggleLabel,
  nowPlaying,
  onArtistResolveStart,
  onMediaViewToggle,
  onUserPlaybackIntent,
  onPreviewStatusChange,
  onTrackResolve,
  previewStatus,
  shareMediaView,
  userRegion,
}: DesktopShareLayoutProps) {
  return (
    <TwoColumnResultGrid
      left={
        <div className="flex flex-col gap-[var(--mc-gap-cards,1.5rem)]" style={{ width: `${MEDIA_W}px` }}>
          <MediaSummaryCard
            content={config}
            animated={animated}
            mediaViewToggleLabel={mediaViewToggleLabel}
            onMediaViewToggle={onMediaViewToggle}
            onUserPlaybackIntent={onUserPlaybackIntent}
            onPreviewStatusChange={onPreviewStatusChange}
            previewStatus={previewStatus}
            shareMediaView={shareMediaView}
          />
          <ServicesCard content={config} animated={animated} />
          {config.ccInfoContent && <CcInfoCard content={config.ccInfoContent} animated={animated} />}
        </div>
      }
      right={
        isArtistColumnShown(artistData, artistLoadStatus) ? (
          <AnimatedArtistColumn
            artistData={artistData}
            artistLoadStatus={artistLoadStatus}
            isLoading={isLoading}
            labels={labels}
            nowPlaying={nowPlaying}
            onArtistResolveStart={onArtistResolveStart}
            onTrackResolve={onTrackResolve}
            userRegion={userRegion}
            widthPx={ARTIST_W}
          />
        ) : null
      }
    />
  );
}
