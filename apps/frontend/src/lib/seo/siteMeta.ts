/**
 * @file What the site says about itself to search engines and to the previews
 * a shared link unfolds into, in one place for every page that says it.
 */

import { SITE_ORIGIN } from "@musiccloud/shared";
import { litAdventCandles } from "@/lib/season/christmasSeason";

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

/**
 * The site's picture in the Christmas season: the landing page at night with
 * the search field in its garland, the four Advent candles burning and snow
 * falling, 1200 by 630 pixels.
 */
const WINTER_SHARE_IMAGE: SiteShareImage = {
  url: `${SITE_ORIGIN.site}/og/musiccloud-winter.jpg`,
  width: 1200,
  height: 630,
  alt: "musiccloud - Share music across every platform, with the search field dressed for Christmas",
};

/**
 * The picture a shared link to the site unfolds into on a date: the winter
 * picture from the first Advent Sunday to 6 January, the plain one otherwise.
 *
 * The pages call it per request, so the picture changes with the season
 * without a deploy. The date is read in the server's time zone, because a
 * preview is fetched by a crawler, not by the visitor.
 *
 * @param date - The moment of the request.
 * @returns The picture for that date.
 */
export function siteShareImage(date: Date): SiteShareImage {
  return litAdventCandles(date) > 0 ? WINTER_SHARE_IMAGE : PLAIN_SHARE_IMAGE;
}
