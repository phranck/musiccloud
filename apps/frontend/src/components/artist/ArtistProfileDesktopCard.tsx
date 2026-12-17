import type { ArtistInfoResponse } from "@musiccloud/shared";
import { ArtistCardShell } from "@/components/artist/ArtistCardShell";
import { ArtistNoticeWell } from "@/components/artist/ArtistNoticeWell";
import { ArtistProfileCard } from "@/components/artist/ArtistProfileCard";
import { artistSectionPresence } from "@/components/artist/artistInfoContent";
import type { ArtistInfoStatus } from "@/components/artist/artistPanelTypes";
import { SectionCardFooterText } from "@/components/cards/SectionCardFooterText";
import { artistCopy } from "@/copy/artist";
import { ArtistLoadStatus } from "@/hooks/useArtistInfo";

interface ArtistProfileDesktopCardProps {
  /** Card title, supplied by the presentation owner (never hardcoded here). */
  title: string;
  /** Credit footer naming the profile data source (supplied from outside). */
  providedBy: string;
  /** The artist-info payload the column shows. */
  data: ArtistInfoResponse;
  /** Blur + spinner while a refetch runs with the previous content still on screen. */
  isRefreshing: boolean;
  /** The current load status; an error without a profile shows a notice. */
  status: ArtistInfoStatus;
}

/**
 * Desktop artist-info card: the artist's profile (image, genres, bio). Self-hides
 * without a profile; shows a notice on an error.
 *
 * @param props - {@link ArtistProfileDesktopCardProps}.
 */
export function ArtistProfileDesktopCard({
  title,
  providedBy,
  data,
  isRefreshing,
  status,
}: ArtistProfileDesktopCardProps) {
  if (!artistSectionPresence(data).profile) {
    // No profile data: an error still surfaces a notice, but a clean empty
    // profile (e.g. a CC artist without Jamendo musicinfo) self-hides so the
    // column shows only its populated cards, matching the
    // PopularTracks/Events/SimilarArtists self-hide behavior.
    if (status !== ArtistLoadStatus.Error) return null;
    return (
      <ArtistCardShell title={title}>
        <div className="px-3 pt-0 pb-3">
          <ArtistNoticeWell message={artistCopy.error} />
        </div>
      </ArtistCardShell>
    );
  }

  return (
    <ArtistCardShell
      title={title}
      footer={providedBy && <SectionCardFooterText>{providedBy}</SectionCardFooterText>}
      isRefreshing={isRefreshing}
    >
      <div className="px-3 pt-0 pb-2">
        <ArtistProfileCard profile={data.profile} />
      </div>
    </ArtistCardShell>
  );
}
