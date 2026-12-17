import type { ArtistInfoResponse } from "@musiccloud/shared";
import { ArtistCardShell } from "@/components/artist/ArtistCardShell";
import { ArtistSectionWell } from "@/components/artist/ArtistSectionWell";
import { artistSectionPresence } from "@/components/artist/artistInfoContent";
import { buildEventsSwapKey } from "@/components/artist/artistSwapKeys";
import { UpcomingEventsSection } from "@/components/artist/UpcomingEventsSection";
import { SectionCardFooterText } from "@/components/cards/SectionCardFooterText";
import { artistCopy } from "@/copy/artist";

interface EventsCardProps {
  /** Card title, supplied by the presentation owner (never hardcoded here). */
  title: string;
  /** The artist-info payload the column shows. */
  data: ArtistInfoResponse;
  /** Blur + spinner while a refetch runs with the previous content still on screen. */
  isRefreshing: boolean;
  /** ISO 3166-1 alpha-2 region used to localize the events. */
  userRegion: string;
}

/**
 * Desktop upcoming-events card. Self-hides without events.
 *
 * @param props - {@link EventsCardProps}.
 */
export function EventsCard({ title, data, isRefreshing, userRegion }: EventsCardProps) {
  if (!artistSectionPresence(data).events) return null;

  return (
    <ArtistCardShell
      title={title}
      footer={<SectionCardFooterText>{artistCopy.eventsProvidedBy(data.events)}</SectionCardFooterText>}
      isRefreshing={isRefreshing}
    >
      <div className="px-3 pt-0 pb-2">
        <ArtistSectionWell hasContent swapKey={buildEventsSwapKey(data)}>
          <UpcomingEventsSection events={data.events} userRegion={userRegion} />
        </ArtistSectionWell>
      </div>
    </ArtistCardShell>
  );
}
