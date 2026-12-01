/**
 * @file What the site says about itself to search engines and to the previews
 * a shared link unfolds into, in one place for every page that says it.
 */

import { SITE_ORIGIN } from "@musiccloud/shared";
import { ADVENT_CANDLE_COUNT, litAdventCandles } from "@/lib/season/christmasSeason";

/** The site's name, as `og:site_name` and the suffix of every page title carry it: `musiccloud`. */
export const SITE_NAME = "musiccloud";

/**
 * What the site is for, in one sentence. The home page's description, and the
 * description of any page that holds no paragraph long enough to describe it.
 */
export const SITE_DESCRIPTION =
  "Paste a Spotify, Apple Music, or YouTube link and get a universal share link that works everywhere.";

/** The language the site writes in, as `og:locale` names it: `en_US`. */
export const SITE_LOCALE = "en_US";

/** A picture a shared link to the site unfolds into, served from the frontend's `public/og/`. */
export interface SiteShareImage {
  /** The picture's absolute address, because a preview is fetched from elsewhere. */
  readonly url: string;
  /** Its width in pixels. */
  readonly width: number;
  /** Its height in pixels. */
  readonly height: number;
  /** What it shows, for anybody who cannot see it. */
  readonly alt: string;
}

/** The site's picture outside the Christmas season: the wordmark on the dark sky, 1024 by 512 pixels. */
const PLAIN_SHARE_IMAGE: SiteShareImage = {
  url: `${SITE_ORIGIN.site}/og/musiccloud.jpg`,
  width: 1024,
  height: 512,
  alt: "musiccloud - Share music across every platform",
};

/** Width of the winter pictures in pixels. */
const WINTER_SHARE_IMAGE_WIDTH = 1200;

/** Height of the winter pictures in pixels. */
const WINTER_SHARE_IMAGE_HEIGHT = 630;

/**
 * The site's picture in the Christmas season with a given number of burning
 * Advent candles: the landing page at night with the search field in its
 * garland and snow falling. Each count has its own file, so a preview that
 * caches by address picks up the next candle.
 *
 * @param litCandles - The number of burning candles, `1` to {@link ADVENT_CANDLE_COUNT}.
 * @returns The picture with that many candles burning.
 */
function winterShareImage(litCandles: number): SiteShareImage {
  return {
    url: `${SITE_ORIGIN.site}/og/musiccloud-winter-${litCandles}.jpg`,
    width: WINTER_SHARE_IMAGE_WIDTH,
    height: WINTER_SHARE_IMAGE_HEIGHT,
    alt: `musiccloud - Share music across every platform, with the search field dressed for Christmas and ${litCandles} of ${ADVENT_CANDLE_COUNT} Advent candles burning`,
  };
}

/** The winter pictures, keyed by the number of burning Advent candles they show. */
const WINTER_SHARE_IMAGES: ReadonlyMap<number, SiteShareImage> = new Map(
  Array.from({ length: ADVENT_CANDLE_COUNT }, (_, index) => [index + 1, winterShareImage(index + 1)] as const),
);

/**
 * The picture a shared link to the site unfolds into on a date: from the
 * first Advent Sunday to 6 January the winter picture with as many burning
 * candles as the landing page shows that day, the plain one otherwise.
 *
 * The pages call it per request, so the picture changes with the season
 * without a deploy. The date is read in the server's time zone, because a
 * preview is fetched by a crawler, not by the visitor.
 *
 * @param date - The moment of the request.
 * @returns The picture for that date.
 */
export function siteShareImage(date: Date): SiteShareImage {
  return WINTER_SHARE_IMAGES.get(litAdventCandles(date)) ?? PLAIN_SHARE_IMAGE;
}
