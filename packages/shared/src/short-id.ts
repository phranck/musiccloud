/**
 * The characters every id this module generates is drawn from, which is
 * nanoid's URL-safe alphabet. Routes validate share codes and entity ids
 * against it, so a value outside it is refused before any lookup.
 */
export const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/** The longest share code a route accepts, which covers every length ever issued. */
export const SHORT_ID_MAX_LENGTH = 64;
