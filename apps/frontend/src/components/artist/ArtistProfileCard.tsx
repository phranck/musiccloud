import type { ArtistInfoResponse } from "@musiccloud/shared";
import { ArtistProfileSection } from "@/components/artist/ArtistProfileSection";
import { ProfileSkeleton } from "@/components/artist/ProfileSkeleton";
import { RecessedCard } from "@/components/cards/RecessedCard";
import { SmoothSwap } from "@/components/ui/SmoothSwap";

type ArtistProfile = ArtistInfoResponse["profile"];

interface ArtistProfileCardProps {
  /** The profile to show, or nothing when the payload carries none. */
  profile: ArtistProfile | null | undefined;
  /**
   * Show the skeleton during a first load. Only the mobile card has one; the
   * desktop column joins once its content is there. Defaults to `false`.
   */
  showInitialSkeleton?: boolean;
}

/**
 * The recessed well holding an artist's profile (image, genres, bio), shared by
 * the desktop and mobile profile cards.
 *
 * @param props - {@link ArtistProfileCardProps}.
 */
export function ArtistProfileCard({ profile, showInitialSkeleton = false }: ArtistProfileCardProps) {
  const profileSwapKey = profile
    ? [profile.imageUrl, profile.genres.join("|"), profile.bioSummary ?? ""].join("::")
    : "profile-empty";

  return (
    <RecessedCard className="p-[var(--mc-pad-artist,0.375rem)] min-h-[108px]">
      <RecessedCard.Body className="max-h-[22rem] overflow-y-auto">
        {showInitialSkeleton ? (
          <ProfileSkeleton />
        ) : profile ? (
          <SmoothSwap swapKey={profileSwapKey}>
            <ArtistProfileSection profile={profile} />
          </SmoothSwap>
        ) : null}
      </RecessedCard.Body>
    </RecessedCard>
  );
}
