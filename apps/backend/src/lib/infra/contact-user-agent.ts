/**
 * @file The `User-Agent` the backend sends to open-data services that ask
 * every client to name itself and a contact: MusicBrainz, Wikidata and
 * Wikipedia.
 *
 * The contact comes from the `MUSICBRAINZ_CONTACT` environment variable, which
 * keeps the name of the first service that needed it.
 */

/** The contact sent in the `User-Agent` when `MUSICBRAINZ_CONTACT` is unset. */
const DEFAULT_CONTACT = "musiccloud@layered.work";

/**
 * Builds the `User-Agent` naming the application and a contact address.
 *
 * @returns `musiccloud/1.0 ( <contact> )`, with the contact read from
 *   `MUSICBRAINZ_CONTACT` on every call and `DEFAULT_CONTACT` when it is unset.
 */
export function contactUserAgent(): string {
  const contact = process.env.MUSICBRAINZ_CONTACT ?? DEFAULT_CONTACT;
  return `musiccloud/1.0 ( ${contact} )`;
}
