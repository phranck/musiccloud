import { type ApiGenreTile, ENDPOINTS } from "@musiccloud/shared";
import { useEffect, useRef } from "react";
import { recessedControlInsetClassName } from "@/components/cards/cardGeometry";
import { GROUPED_CORNER_FULL, GROUPED_CORNER_INNER } from "@/components/cards/groupedCorners";
import { RecessedCard } from "@/components/cards/RecessedCard";
import { GenrePanelShell } from "@/components/discovery/GenrePanelShell";
import { CoverImage } from "@/components/ui/CoverImage";
import { EmbossedButton } from "@/components/ui/EmbossedButton";
import { LazyGenreArtwork } from "@/components/ui/LazyGenreArtwork";
import { SlideArtworkKind } from "@/components/ui/SlideArtworkTypes";
import { discoveryCopy } from "@/copy/discovery";
import { safeCssColor } from "@/lib/platform/cssColor";
import { cn } from "@/lib/utils";

interface GenreBrowseGridProps {
  genres: ApiGenreTile[];
  onSelect: (genreName: string) => void;
}

/**
 * Grid of genre tiles, shown when the user submits `genre:?`. Clicking a tile
 * triggers a full `genre:<name>` search via the parent's submit handler. Illustrations and external covers need a label. Legacy generated tiles include their name.
 *
 * The panel chrome (fade-in, headline, scroll-capped embossed card) comes from
 * the shared {@link GenrePanelShell}.
 * The grid rises in as one element with the CSS `animate-slide-up`, which the
 * browser runs off the main thread. Tiles rising one by one keep Safari
 * repainting the whole scrolling grid for as long as any tile still moves: 22
 * to 27 dropped frames when the grid opens, against 5 with one rising element
 * (Safari 27, iPad simulator). It stays CSS rather than GSAP,
 * which would drive it from the main thread while the tiles mount (exception
 * inventory in `styles/animations.css`).
 *
 * Each tile skips rendering while it is outside the scrolled view
 * (`content-visibility: auto`). The grid holds about 250 tiles and shows a
 * dozen; painting all of them cost two frames of about 300 ms as it opened,
 * against none over 70 ms when only the visible ones paint (Safari 27, iPad
 * simulator, production build). The tile keeps its square from
 * `aspect-square`; the intrinsic size stays below the narrowest column so it
 * never stretches a tile.
 */
export function GenreBrowseGrid({ genres, onSelect }: GenreBrowseGridProps) {
  const well = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = well.current?.firstElementChild;
    if (!grid) return;
    const update = () => {
      const tiles = Array.from(grid.querySelectorAll<HTMLDivElement>(":scope > div"));
      const first = tiles[0];
      const last = tiles.at(-1);
      if (!first || !last) return;
      const positions = tiles.map((t) => [t.offsetTop, t.offsetLeft]);
      const left = first.offsetLeft;
      const right = Math.max(...positions.map(([, x]) => x));
      const top = first.offsetTop;
      const bottom = last.offsetTop;
      tiles.forEach((tile, i) => {
        const [y, x] = positions[i];
        const button = tile.querySelector("button");
        if (button)
          button.style.borderRadius = [
            y === top && x === left,
            y === top && x === right,
            y === bottom && x === right,
            y === bottom && x === left,
          ]
            .map((full) => (full ? GROUPED_CORNER_FULL : GROUPED_CORNER_INNER))
            .join(" ");
      });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  return (
    <GenrePanelShell
      title={discoveryCopy.genreBrowse.title}
      subtitle={discoveryCopy.genreBrowse.subtitle}
      maxWidthClass="md:max-w-5xl"
      bodyClassName="flex flex-col"
    >
      <RecessedCard ref={well} className={cn("max-h-full min-h-0 flex flex-col", recessedControlInsetClassName)}>
        <RecessedCard.Body
          scrollable
          className="animate-slide-up rounded-[calc(var(--mc-recessed-radius-base)-var(--mc-recessed-padding))] grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-[var(--mc-gap-list)]"
        >
          {genres.map((genre) => {
            const illustrated = genre.artworkUrl.startsWith(ENDPOINTS.frontend.genreArtwork("tile-"));
            // When the artwork has been generated at least once, the
            // backend inlines its dominant accent; apply it as a scoped
            // CSS variable so every `var(--color-accent)` consumer inside
            // the tile (border, glow, hover) picks it up automatically.
            const accent = safeCssColor(genre.accentColor);
            const tileStyle = (accent ? { ["--color-accent" as string]: accent } : undefined) as
              | React.CSSProperties
              | undefined;

            return (
              <div
                key={genre.name}
                className="group/genre relative aspect-square flex [content-visibility:auto] [contain-intrinsic-size:auto_100px] pointer-fine:hover:z-10 pointer-fine:hover:[content-visibility:visible]"
                style={tileStyle}
              >
                <EmbossedButton
                  as="button"
                  type="button"
                  onClick={() => onSelect(genre.name)}
                  className="relative w-full h-full p-0 overflow-visible"
                  aria-label={discoveryCopy.genreBrowse.search(genre.displayName)}
                >
                  <div
                    className={cn(
                      "relative size-full origin-center rounded-[inherit] overflow-hidden",
                      "motion-safe:transition-[scale,filter,box-shadow] duration-200 ease-in-out",
                      "motion-safe:pointer-fine:group-hover/genre:scale-[1.04] pointer-fine:group-hover/genre:brightness-105",
                      "pointer-fine:group-hover/genre:shadow-lg pointer-fine:group-hover/genre:shadow-black/45",
                    )}
                  >
                    {illustrated ? (
                      <CoverImage artworkUrl={genre.artworkUrl} kind={SlideArtworkKind.Square} imgDim={250} />
                    ) : (
                      <LazyGenreArtwork url={genre.artworkUrl} />
                    )}
                    {(genre.artworkUrl.startsWith("https://") || illustrated) && (
                      <span className="absolute inset-0 flex items-end justify-center bg-linear-to-t from-black/65 from-10% via-black/10 via-60% to-transparent p-[var(--mc-pad-recessed)] text-lg text-white font-semibold text-balance leading-tight text-shadow-sm text-shadow-black/50 [overflow-wrap:anywhere]">
                        {genre.displayName}
                      </span>
                    )}
                  </div>
                </EmbossedButton>
              </div>
            );
          })}
        </RecessedCard.Body>
      </RecessedCard>
    </GenrePanelShell>
  );
}
