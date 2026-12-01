import { CANDLE_HEADROOM } from "./adventCandleGeometry";
import { HANGING_STAR_REACH } from "./garlandGeometry";

/** The size of the room above the pill, from the candles' reach. */
const CANDLE_HEADROOM_STYLE = { height: CANDLE_HEADROOM } as const;

/** The size of the room below the pill, from the hanging stars' reach. */
const HANGING_STAR_ROOM_STYLE = { height: HANGING_STAR_REACH } as const;

/**
 * Empty room above the decorated pill for the Advent candles standing on it,
 * so the tallest flame clears the logo. The decoration is absolutely
 * positioned and takes no room in the flow, so the page keeps it here.
 */
export function CandleHeadroom() {
  return <div aria-hidden="true" className="w-full shrink-0" style={CANDLE_HEADROOM_STYLE} />;
}

/**
 * Empty room below the decorated pill for the stars hanging from its ends.
 * From `md` the content below is narrower than the pill and the stars hang
 * beside it, so the room is only kept on narrower screens.
 */
export function HangingStarRoom() {
  return <div aria-hidden="true" className="w-full shrink-0 md:hidden" style={HANGING_STAR_ROOM_STYLE} />;
}
