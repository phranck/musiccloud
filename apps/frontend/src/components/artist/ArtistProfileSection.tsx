import type { ArtistProfile } from "@musiccloud/shared";
import { RecessedCard } from "@/components/cards/RecessedCard";
import { MarkdownHtml } from "@/components/markdown/MarkdownHtml";
import { TftScreen } from "@/components/ui/TftScreen";
import { artistCopy } from "@/copy/artist";
import { formatCount } from "@/lib/format/count";
import { EXTERNAL_LINK_ATTRS, linkify } from "@/lib/linkify";
import { cn } from "@/lib/utils";

/** Props for {@link ArtistProfileSection}. */
interface ArtistProfileSectionProps {
  /** The profile to show, as the Artist Info API serves it. */
  profile: ArtistProfile;
}

/** Prose styling for the bio's `<p>`/`<br>` markup rendered via {@link MarkdownHtml}. */
const BIO_PROSE_CLASS =
  "[&_p]:mc-txt-recessed-normal [&_p]:text-base [&_p]:text-text-secondary [&_p]:leading-relaxed [&_p:not(:first-child)]:mt-2";

/** Whether a bio string carries HTML markup (CC bios) vs. plain text (commercial). */
function looksLikeHtml(value: string): boolean {
  return /<\w+[^>]*>/.test(value);
}

/**
 * The artist's picture, genres, fan count, similar artists and biography.
 *
 * The picture floats, so the text wraps around it. A biography that names its
 * article in `bioUrl` ends with a link to that article and the license of the
 * text, which Wikipedia's license requires beside every reuse.
 */
export function ArtistProfileSection({ profile }: ArtistProfileSectionProps) {
  return (
    <div>
      {/* The artwork floats so the genres, stats and bio wrap around it. */}
      {profile.imageUrl && (
        <RecessedCard
          className="float-left mr-[var(--mc-gap-artist,1rem)] mb-2 p-0 size-24 relative overflow-hidden"
          radius={{ base: "4px", sm: "8px" }}
          borderWidth="2px"
        >
          <RecessedCard.Body className="contents">
            {/* The artist thumbnail is a plain recessed image: the cover plus the
                inset frame shadow, deliberately without the LCD tint/grid/sheen
                so the photo reads naturally. */}
            <TftScreen className="size-full">
              <TftScreen.Cover image={profile.imageUrl} alt="" />
              <TftScreen.Shadow />
            </TftScreen>
          </RecessedCard.Body>
        </RecessedCard>
      )}

      {profile.genres.length > 0 && (
        <div className="mb-2">
          {profile.genres.map((g) => (
            <span
              key={g}
              className="mc-txt-recessed-dimmed mr-1.5 mb-1.5 inline-block rounded-full border border-white/[0.08] bg-white/[0.06] px-2 py-0.5 text-xs text-text-secondary capitalize"
            >
              {g}
            </span>
          ))}
        </div>
      )}

      {profile.followers != null && (
        <p className="mc-txt-recessed-normal text-sm text-text-secondary">
          {formatCount(profile.followers)} {artistCopy.fanCount}
        </p>
      )}

      {profile.similarArtists.length > 0 && (
        <p className="mc-txt-recessed-normal text-sm text-text-secondary mt-1">
          {artistCopy.similar}: {profile.similarArtists.join(" · ")}
        </p>
      )}

      {profile.bioSummary &&
        (looksLikeHtml(profile.bioSummary) ? (
          <MarkdownHtml html={profile.bioSummary} className={cn(BIO_PROSE_CLASS, "mt-3")} linkify />
        ) : (
          <p className="mc-txt-recessed-normal text-base text-text-secondary leading-relaxed mt-3">
            {linkify(profile.bioSummary)}
            {profile.bioUrl && (
              <span className="whitespace-nowrap">
                {" ("}
                <a href={profile.bioUrl} className="mc-cardlink" {...EXTERNAL_LINK_ATTRS}>
                  {artistCopy.bioSource}
                </a>
                {`, ${artistCopy.bioLicense})`}
              </span>
            )}
          </p>
        ))}

      <div className="clear-both" />
    </div>
  );
}
