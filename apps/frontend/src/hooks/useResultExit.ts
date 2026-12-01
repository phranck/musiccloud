import { type MouseEvent, useCallback, useEffect, useEffectEvent } from "react";

/** Session storage key that asks the hero field to take focus when it shows again; `HeroInput` reads and removes it. */
const FOCUS_HERO_KEY = "mc:focusHero";

/** Value stored under {@link FOCUS_HERO_KEY} while the request is open. */
const FOCUS_HERO_REQUESTED = "1";

/** Inputs of {@link useResultExit}. */
export interface ResultExitOptions {
  /** Whether the page shows the compact pill. Escape only acts while it does. */
  showCompact: boolean;
  /** Whether a share result or a Creative-Commons result is on screen. Escape then leaves it as the logo does. */
  showsResult: boolean;
  /** Arms the field's flight back to its idle place, before the search is cleared. */
  armFieldReturn: () => void;
  /** Empties the search field. */
  resetInput: () => void;
  /** Clears the search and returns the page to its idle state. */
  clearSearch: () => void;
}

/** The ways out of a search that {@link useResultExit} hands to the page. */
export interface ResultExit {
  /** Click handler for the logo on a result page: a plain left click leaves the result and focuses the empty field. */
  handleShareLogoClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Clears the search and lets the field fly back to its idle place, as the field's clear button does. */
  returnToField: () => void;
}

/**
 * Leaving a search on the landing page: by the result page's logo, by the
 * field's clear button, and by Escape while the pill is compact.
 *
 * Leaving a result empties the field, asks the hero field to take focus once it
 * shows again, and clears the search. Leaving any other compact state (choices,
 * genre lists) also arms the field's return flight first. Escape is handled on
 * `document`, so it works wherever the focus is. A modified or non-left click
 * on the logo keeps the browser's own behavior, such as opening a new tab.
 *
 * @param options - The page state and actions the exits act on.
 * @returns The logo's click handler and the field's return action.
 */
export function useResultExit({
  showCompact,
  showsResult,
  armFieldReturn,
  resetInput,
  clearSearch,
}: ResultExitOptions): ResultExit {
  const leaveResult = useCallback(() => {
    try {
      window.sessionStorage.setItem(FOCUS_HERO_KEY, FOCUS_HERO_REQUESTED);
    } catch {
      // sessionStorage can be unavailable in private or locked-down contexts.
    }
    resetInput();
    clearSearch();
  }, [resetInput, clearSearch]);

  const returnToField = useCallback(() => {
    armFieldReturn();
    resetInput();
    clearSearch();
  }, [armFieldReturn, resetInput, clearSearch]);

  const handleShareLogoClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      leaveResult();
    },
    [leaveResult],
  );

  const handleEscapeKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || !showCompact) return;
    event.preventDefault();
    if (showsResult) leaveResult();
    else returnToField();
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleEscapeKey(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return { handleShareLogoClick, returnToField };
}
