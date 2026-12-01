/**
 * Shooting stars that now and then cross the night sky diagonally, drawn on
 * the same 2D canvas as the snow. They only launch while the sky is night.
 */

import { coinFlip, type RandomSource, type Range, randomInRange } from "./seededRandom";

/** Range of the wait between two shooting stars, in seconds. */
const LAUNCH_INTERVAL_SECONDS: Range = [20, 45];

/** Range of the angle below the horizon the star travels at, in degrees. */
const ANGLE_DEGREES: Range = [18, 34];

/** Range of the start position of a star travelling right, as a share of the sky width. */
const START_X_RIGHTWARD: Range = [0.06, 0.51];

/** Range of the start position of a star travelling left, as a share of the sky width. */
const START_X_LEFTWARD: Range = [0.49, 0.94];

/** Range of the start height, as a share of the sky height. */
const START_Y: Range = [0.04, 0.32];

/** Range of the distance the head travels, in pixels. */
const TRAVEL_PIXELS: Range = [280, 480];

/** Range of the tail's full length, in pixels. */
const TAIL_PIXELS: Range = [90, 150];

/** Range of the flight's duration, in seconds. */
const DURATION_SECONDS: Range = [0.9, 1.4];

/** Share of the flight over which the tail grows to its full length. */
const TAIL_GROWTH_SHARE = 0.25;

/** Share of the flight over which the star fades in. */
const FADE_IN_SHARE = 0.15;

/** Share of the flight after which the star fades out. */
const FADE_OUT_START = 0.6;

/** Width of the streak in pixels. */
const STREAK_WIDTH = 1.7;

/** Radius of the glowing head in pixels. */
const HEAD_RADIUS = 6;

/** Position along the streak where its bright core gives way to the bluish tail. */
const STREAK_CORE_STOP = 0.3;

/** Degrees in half a turn, to convert degrees into radians. */
const DEGREES_PER_HALF_TURN = 180;

/** One star in flight. */
interface Meteor {
  /** Start, horizontal, in pixels. */
  readonly x: number;
  /** Start, vertical, in pixels. */
  readonly y: number;
  /** Horizontal part of the unit direction. */
  readonly directionX: number;
  /** Vertical part of the unit direction. */
  readonly directionY: number;
  /** Distance the head travels, in pixels. */
  readonly travel: number;
  /** Full tail length in pixels. */
  readonly tail: number;
  /** Flight duration in seconds. */
  readonly duration: number;
  /** Time of launch, in the clock's seconds. */
  readonly start: number;
}

/**
 * Launches and draws shooting stars. The caller owns the canvas and the frame
 * clock and says whether the sky is currently night.
 */
export class ShootingStars {
  /** The star in flight, or `null` between two stars. */
  private meteor: Meteor | null = null;

  /** Clock time of the next launch, in seconds. */
  private nextLaunch: number;

  /**
   * @param random - The source of launch times, positions and shapes.
   * @param seconds - The clock's current time, from which the first wait counts.
   */
  constructor(
    private readonly random: RandomSource,
    seconds: number,
  ) {
    this.nextLaunch = seconds + randomInRange(random, LAUNCH_INTERVAL_SECONDS);
  }

  /**
   * Launches a star when it is due and the sky is night, and draws the star in flight.
   * When the launch falls on a day sky it is skipped and the next one is scheduled.
   *
   * @param context - The sky's 2D context, scaled to CSS pixels.
   * @param seconds - The clock's current time.
   * @param width - Sky width in CSS pixels.
   * @param height - Sky height in CSS pixels.
   * @param isNight - Whether the sky is currently night.
   */
  render(context: CanvasRenderingContext2D, seconds: number, width: number, height: number, isNight: boolean): void {
    if (!this.meteor && seconds >= this.nextLaunch) {
      if (isNight) this.meteor = this.launch(seconds, width, height);
      this.nextLaunch = seconds + randomInRange(this.random, LAUNCH_INTERVAL_SECONDS);
    }
    if (this.meteor) this.draw(context, this.meteor, seconds);
  }

  /**
   * Picks a new star's path.
   *
   * @param seconds - The launch time.
   * @param width - Sky width in CSS pixels.
   * @param height - Sky height in CSS pixels.
   * @returns The star in flight.
   */
  private launch(seconds: number, width: number, height: number): Meteor {
    const rightward = coinFlip(this.random);
    const angle = (randomInRange(this.random, ANGLE_DEGREES) * Math.PI) / DEGREES_PER_HALF_TURN;
    return {
      x: width * randomInRange(this.random, rightward ? START_X_RIGHTWARD : START_X_LEFTWARD),
      y: height * randomInRange(this.random, START_Y),
      directionX: Math.cos(angle) * (rightward ? 1 : -1),
      directionY: Math.sin(angle),
      travel: randomInRange(this.random, TRAVEL_PIXELS),
      tail: randomInRange(this.random, TAIL_PIXELS),
      duration: randomInRange(this.random, DURATION_SECONDS),
      start: seconds,
    };
  }

  /**
   * Draws a star's streak and head, easing out as it flies and fading at both ends.
   * Clears the star once its flight is over.
   *
   * @param context - The sky's 2D context.
   * @param meteor - The star in flight.
   * @param seconds - The clock's current time.
   */
  private draw(context: CanvasRenderingContext2D, meteor: Meteor, seconds: number): void {
    const progress = (seconds - meteor.start) / meteor.duration;
    if (progress >= 1) {
      this.meteor = null;
      return;
    }
    const eased = 1 - (1 - progress) * (1 - progress);
    const headX = meteor.x + meteor.directionX * meteor.travel * eased;
    const headY = meteor.y + meteor.directionY * meteor.travel * eased;
    const tailLength = meteor.tail * Math.min(1, progress / TAIL_GROWTH_SHARE);
    const tailX = headX - meteor.directionX * tailLength;
    const tailY = headY - meteor.directionY * tailLength;
    const opacity =
      progress < FADE_IN_SHARE
        ? progress / FADE_IN_SHARE
        : progress > FADE_OUT_START
          ? (1 - progress) / (1 - FADE_OUT_START)
          : 1;
    const streak = context.createLinearGradient(headX, headY, tailX, tailY);
    streak.addColorStop(0, `rgb(255 255 255 / ${opacity})`);
    streak.addColorStop(STREAK_CORE_STOP, `rgb(200 225 255 / ${opacity / 2})`);
    streak.addColorStop(1, "rgb(160 200 255 / 0)");
    context.strokeStyle = streak;
    context.lineWidth = STREAK_WIDTH;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(tailX, tailY);
    context.lineTo(headX, headY);
    context.stroke();
    const head = context.createRadialGradient(headX, headY, 0, headX, headY, HEAD_RADIUS);
    head.addColorStop(0, `rgb(255 255 255 / ${opacity})`);
    head.addColorStop(1, "rgb(200 225 255 / 0)");
    context.fillStyle = head;
    context.beginPath();
    context.arc(headX, headY, HEAD_RADIUS, 0, 2 * Math.PI);
    context.fill();
  }
}
