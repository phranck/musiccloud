import { type Dispatch, useEffect, useLayoutEffect, useRef } from "react";
import { pathFromShortUrl, replaceBrowserUrlWithShortUrl } from "@/lib/share/short-url";
import { type AppAction, AppStateType, type ReducerState, type SearchPosition } from "@/lib/types/app";

interface SearchEntry extends ReducerState {
  position: SearchPosition;
}

/** Capture the list before the panel collapses. Only a successful selection commits it. */
export function captureSearch({ screen, stack }: ReducerState, id: string): SearchEntry {
  const row = searchRow(document, id);
  return {
    screen,
    stack,
    position: { id, scrollY: window.scrollY, columnTop: row?.closest(".overflow-y-auto")?.scrollTop ?? 0 },
  };
}

/** Discard a superseded list without dropping Astro's navigation or scroll state. */
export function forgetSearch() {
  const { mcSearch, mcSelection, ...navigation } = window.history.state ?? {};
  if (mcSearch || mcSelection) window.history.replaceState(navigation, "");
}

function pushSelection(entry: SearchEntry, shortUrl: string) {
  const { mcSearch: _previous, ...navigation } = window.history.state ?? {};
  const next = { ...navigation, mcSelection: true };
  if (typeof next.index === "number") {
    next.index += 1;
    next.scrollX = 0;
    next.scrollY = 0;
  }
  window.history.replaceState({ ...navigation, scrollY: entry.position.scrollY, mcSearch: entry }, "");
  window.history.pushState(next, "", pathFromShortUrl(shortUrl));
}

/**
 * Astro owns traversal. A traversal to / mounts a new landing island, even when
 * the original selection was rendered in place. Keep the list on that entry so
 * it also survives a full document load of the share and its subsequent Back.
 */
export function useSearchHistory(shortUrl: string | undefined, dispatch: Dispatch<AppAction>, cancel: () => void) {
  const pending = useRef<SearchEntry | null>(null);
  const ownsRoute = useRef(false);
  useEffect(() => {
    function restore() {
      const entry: SearchEntry | undefined = window.history.state?.mcSearch;
      if (
        window.location.pathname === "/" &&
        (entry?.screen?.type === AppStateType.Disambiguation || entry?.screen?.type === AppStateType.GenreSearch)
      ) {
        dispatch({ type: "RESTORE_SEARCH", entry });
      }
    }
    function onTraverse() {
      cancel();
      pending.current = null;
      ownsRoute.current = false;
      // Astro skips the island swap for a same-page fragment traversal.
      if (window.location.hash) restore();
    }
    restore();
    window.addEventListener("popstate", onTraverse);
    return () => window.removeEventListener("popstate", onTraverse);
  }, [dispatch, cancel]);

  useEffect(() => {
    if (shortUrl) {
      if (pending.current) pushSelection(pending.current, shortUrl);
      else replaceBrowserUrlWithShortUrl(shortUrl);
      pending.current = null;
      ownsRoute.current = true;
    } else if (ownsRoute.current) {
      replaceBrowserUrlWithShortUrl("/");
      ownsRoute.current = false;
    }
  }, [shortUrl]);
  return pending;
}

/** Run on the lazy panel's mount, once the row exists and can receive focus. */
export function useSearchPanel(position: SearchPosition | undefined) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => restoreSearchPosition(panel.current, position), [position]);
  return panel;
}

function searchRow(root: ParentNode, id: string) {
  const rows = root.querySelectorAll<HTMLElement>("[data-disambiguation-card],[data-genre-result]");
  return Array.from(rows).find(({ dataset }) => (dataset.disambiguationCard ?? dataset.genreResult) === id);
}

function restoreSearchPosition(panel: HTMLElement | null, position: SearchPosition | undefined) {
  if (!position || !panel) return;
  const row = searchRow(panel, position.id);
  const column = row?.closest<HTMLElement>(".overflow-y-auto");
  if (column) column.scrollTop = position.columnTop;
  window.scrollTo({ top: position.scrollY, behavior: "instant" });
  row?.querySelector("button")?.focus({ preventScroll: true });
}
