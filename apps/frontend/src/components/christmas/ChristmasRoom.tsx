import { cn } from "@/lib/utils";
import { CANDLE_HEADROOM } from "./adventCandleGeometry";
import { HANGING_STAR_REACH } from "./garlandGeometry";
import { ROOM_OPENING_CLASS } from "./seasonArrival";

/** The size of the room above the pill, from the candles' reach. */
const CANDLE_HEADROOM_STYLE = { height: CANDLE_HEADROOM } as const;

/** The size of the room below the pill, from the hanging stars' reach. */
const HANGING_STAR_ROOM_STYLE = { height: HANGING_STAR_REACH } as const;

/** Props of {@link CandleHeadroom} and {@link HangingStarRoom}. */
export interface ChristmasRoomProps {
  /**
   * Whether the room opens from no height to its own as it mounts, `true`
   * while the season arrives on a page that already stands. `false`, the
   * default, gives the room its full height at once.
   */
  opening?: boolean;
}

/**
 * Empty room above the decorated pill for the Advent candles standing on it,
 * so the tallest flame clears the logo. The decoration is absolutely
 * positioned and takes no room in the flow, so the page keeps it here.
 */
export function CandleHeadroom({ opening = false }: ChristmasRoomProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("w-full shrink-0", opening && ROOM_OPENING_CLASS)}
      style={CANDLE_HEADROOM_STYLE}
    />
  );
}

/**
 * Empty room below the decorated pill for the stars hanging from its ends.
 * From `md` the content below is narrower than the pill and the stars hang
 * beside it, so the room is only kept on narrower screens.
 */
export function HangingStarRoom({ opening = false }: ChristmasRoomProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("w-full shrink-0 md:hidden", opening && ROOM_OPENING_CLASS)}
      style={HANGING_STAR_ROOM_STYLE}
    />
  );
}
