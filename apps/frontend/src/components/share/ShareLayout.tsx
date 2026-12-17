/**
 * ShareLayout
 *
 * Desktop/tablet: split media, actions, services, and artist data cards,
 *                 horizontally centered. Artist data is fetched immediately.
 *
 * Mobile: SharePageCard only, with a button that opens ArtistInfoCard
 *         as a bottom sheet.
 */

import type { ArtistInfoResponse, ArtistTopTrack } from "@musiccloud/shared";
import { type Dispatch, useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef } from "react";
import { createPortal } from "react-dom";

const ShareUiActionType = {
  ArtistFetchFinished: "artistFetchFinished",
  ArtistReadyHidden: "artistReadyHidden",
  ArtistReadyVisible: "artistReadyVisible",
  CloseSheet: "closeSheet",
  MediaViewRestored: "mediaViewRestored",
  MediaViewToggled: "mediaViewToggled",
  OpenSheet: "openSheet",
  PreviewStatusChanged: "previewStatusChanged",
  PropsChanged: "propsChanged",
  ResolveErrorHidden: "resolveErrorHidden",
  ResolveErrorVisible: "resolveErrorVisible",
  ResolveStarted: "resolveStarted",
  Resolved: "resolved",
} as const;

interface ShareUiState {
  artistReadyVisible: boolean;
  currentArtistContext: ArtistInfoContext;
  currentArtistName: string;
  currentConfig: MediaCardContentConfiguration;
  lastPropsConfigKey: string;
  previewStatus: AudioStatus | null;
  /** The row candidate the shown track was resolved from in place; `null` when the page opened on it. */
  resolvedCandidate: string | null;
  resolveErrorVisible: boolean;
  resolveTriggeredArtistLoad: boolean;
  shareMediaView: ShareMediaViewType;
  sheetOpen: boolean;
}
type ShareUiAction =
  | { type: typeof ShareUiActionType.ArtistFetchFinished }
  | { type: typeof ShareUiActionType.ArtistReadyHidden }
  | { type: typeof ShareUiActionType.ArtistReadyVisible }
  | { type: typeof ShareUiActionType.CloseSheet }
  | { type: typeof ShareUiActionType.MediaViewRestored; view: ShareMediaViewType }
  | { type: typeof ShareUiActionType.MediaViewToggled }
  | { type: typeof ShareUiActionType.OpenSheet }
  | { type: typeof ShareUiActionType.PreviewStatusChanged; status: AudioStatus | null }
  | {
      type: typeof ShareUiActionType.PropsChanged;
      artistContext: ArtistInfoContext;
      artistName: string;
      config: MediaCardContentConfiguration;
      configKey: string;
    }
  | { type: typeof ShareUiActionType.ResolveErrorHidden }
  | { type: typeof ShareUiActionType.ResolveErrorVisible }
  | { type: typeof ShareUiActionType.ResolveStarted }
  | {
      type: typeof ShareUiActionType.Resolved;
      artistContext?: ArtistInfoContext;
      artistName?: string;
      candidate: string;
      config: MediaCardContentConfiguration;
    };

function shareUiReducer(state: ShareUiState, action: ShareUiAction): ShareUiState {
  switch (action.type) {
    case ShareUiActionType.ArtistFetchFinished:
      return { ...state, resolveTriggeredArtistLoad: false };
    case ShareUiActionType.ArtistReadyHidden:
      return { ...state, artistReadyVisible: false };
    case ShareUiActionType.ArtistReadyVisible:
      return { ...state, artistReadyVisible: true };
    case ShareUiActionType.CloseSheet:
      return { ...state, sheetOpen: false };
    case ShareUiActionType.MediaViewRestored:
      return { ...state, shareMediaView: action.view };
    case ShareUiActionType.MediaViewToggled:
      return { ...state, shareMediaView: nextShareMediaView(state.shareMediaView) };
    case ShareUiActionType.OpenSheet:
      return { ...state, sheetOpen: true };
    case ShareUiActionType.PreviewStatusChanged:
      return { ...state, previewStatus: action.status };
    case ShareUiActionType.PropsChanged:
      if (state.lastPropsConfigKey === action.configKey) return state;
      return {
        ...state,
        currentArtistContext: action.artistContext,
        currentArtistName: action.artistName,
        currentConfig: action.config,
        lastPropsConfigKey: action.configKey,
        // A new entity re-keys (and re-mounts) the audio hub; it reports no
        // status on mount, so a stale `playing` would otherwise stick. A stale
        // resolve error from the previous entity is likewise no longer relevant.
        previewStatus: null,
        resolvedCandidate: null,
        resolveErrorVisible: false,
      };
    case ShareUiActionType.ResolveErrorHidden:
      return { ...state, resolveErrorVisible: false };
    case ShareUiActionType.ResolveErrorVisible:
      return { ...state, resolveErrorVisible: true };
    case ShareUiActionType.ResolveStarted:
      return { ...state, resolveErrorVisible: false, resolveTriggeredArtistLoad: true };
    case ShareUiActionType.Resolved:
      return {
        ...state,
        currentArtistContext: action.artistContext ?? state.currentArtistContext,
        currentArtistName: action.artistName ?? state.currentArtistName,
        currentConfig: action.config,
        // An in-place track swap re-keys (and re-mounts) the audio hub; the
        // fresh hub reports no status on mount, so clear the stale one here
        // (otherwise the VFD keeps showing "playing" after the audio stopped).
        // A prior resolve error no longer applies to the freshly resolved track.
        previewStatus: null,
        resolvedCandidate: action.candidate,
        resolveErrorVisible: false,
      };
  }
}

function initialShareUiState({
  artistInfoContext,
  artistName,
  config,
}: Pick<ShareLayoutProps, "artistInfoContext" | "artistName" | "config">): ShareUiState {
  return {
    artistReadyVisible: false,
    currentArtistContext: artistInfoContext ?? artistInfoContextFromConfig(config),
    currentArtistName: artistName,
    currentConfig: config,
    lastPropsConfigKey: configIdentity(config),
    previewStatus: null,
    resolvedCandidate: null,
    resolveErrorVisible: false,
    resolveTriggeredArtistLoad: false,
    // Always the server's default. The persisted view is restored after mount
    // (see the restore effect) so the SSR markup and the client's first render
    // match — reading localStorage here would diverge and trip a hydration
    // mismatch on the cover stage.
    shareMediaView: ShareMediaView.Cover,
    sheetOpen: false,
  };
}

import { isArtistSheetButtonShown } from "@/components/artist/artistInfoContent";
import type { ArtistCardLabels } from "@/components/artist/artistPanelTypes";
import { buildNowPlayingTrack } from "@/components/artist/nowPlayingTrack";
import { AudioStatus } from "@/components/audio/AudioStatus";
import { DesktopShareLayout } from "@/components/share/DesktopShareLayout";
import { MobileArtistSheet } from "@/components/share/MobileArtistSheet";
import { MobileShareLayout } from "@/components/share/MobileShareLayout";
import { ShareBackLink } from "@/components/share/ShareBackLink";
import { ShareMediaView, type ShareMediaView as ShareMediaViewType } from "@/components/share/ShareMediaView.types";
import { CoverNudgeProvider } from "@/context/CoverNudgeContext";
import { ToastProvider } from "@/context/ToastContext";
import { artistCopy } from "@/copy/artist";
import { audioCopy } from "@/copy/audio";
import { shareCopy } from "@/copy/share";
import { ArtistLoadStatus, useArtistInfo } from "@/hooks/useArtistInfo";
import { useCoverNudgeController } from "@/hooks/useCoverNudgeController";
import { useIsClient } from "@/hooks/useIsClient";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useOverlayEscape } from "@/hooks/useOverlayEscape";
import { CardSignal, sendMusicSignal } from "@/lib/analytics/umami";
import { detectRegion } from "@/lib/geo/detect-region";
import { sideForTrackTitle } from "@/lib/media/vinyl-side";
import { REDUCED_MOTION_QUERY } from "@/lib/motion/setup";
import { sameAlbum } from "@/lib/resolve/album-identity";
import { preloadResolvedMedia } from "@/lib/resolve/preload-media";
import { commercialTrackResolver, type TrackResolver } from "@/lib/resolve/track-resolver";
import type { ArtistInfoContext } from "@/lib/share/artist-info-client";
import { replaceBrowserUrlWithShortUrl } from "@/lib/share/short-url";
import { type MediaCardContentConfiguration, MediaCardContentTypeValue, MediaKindValue } from "@/lib/types/media-card";

export type { ArtistInfoContext };

/**
 * Budget for an artist-column row's in-place resolve plus the preload of its
 * cover and audio. Longer than the 15 s the Astro proxy gives the backend, so a
 * backend timeout is reported by the proxy rather than cut off by this abort.
 */
const TRACK_RESOLVE_TIMEOUT_MS = 20000;

const SHARE_MEDIA_VIEW_TOGGLE_KEY = "p";
const SHARE_MEDIA_VIEW_STORAGE_KEY = "musiccloud:share-media-view";
const SHARE_MEDIA_VIEW_TOGGLE_SELECTOR = "[data-media-view-toggle='true']";
const SHARE_MEDIA_TOGGLE_TARGET_SELECTOR =
  "input, textarea, select, button, a[href], [contenteditable='true'], [contenteditable='']";

function readPersistedShareMediaView(): ShareMediaViewType {
  const documentView = readDocumentShareMediaView();
  if (documentView) return documentView;

  if (typeof window === "undefined") return ShareMediaView.Cover;
  try {
    return window.localStorage.getItem(SHARE_MEDIA_VIEW_STORAGE_KEY) === ShareMediaView.Turntable
      ? ShareMediaView.Turntable
      : ShareMediaView.Cover;
  } catch {
    return ShareMediaView.Cover;
  }
}

function readDocumentShareMediaView(): ShareMediaViewType | null {
  if (typeof document === "undefined") return null;
  const view = document.documentElement.dataset.shareMediaView;
  if (view === ShareMediaView.Turntable) return ShareMediaView.Turntable;
  if (view === ShareMediaView.Cover) return ShareMediaView.Cover;
  return null;
}

function writeDocumentShareMediaView(view: ShareMediaViewType): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.shareMediaView = view;
}

function persistShareMediaView(view: ShareMediaViewType): void {
  writeDocumentShareMediaView(view);
  try {
    window.localStorage.setItem(SHARE_MEDIA_VIEW_STORAGE_KEY, view);
  } catch {
    // Storage can be blocked in private/embedded contexts. The in-session
    // toggle should keep working even when persistence is unavailable.
  }
}

function nextShareMediaView(view: ShareMediaViewType): ShareMediaViewType {
  return view === ShareMediaView.Cover ? ShareMediaView.Turntable : ShareMediaView.Cover;
}

function isShareMediaToggleTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest(SHARE_MEDIA_VIEW_TOGGLE_SELECTOR)) return false;
  return Boolean(target.closest(SHARE_MEDIA_TOGGLE_TARGET_SELECTOR));
}

function shouldIgnoreShareMediaViewToggle(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== SHARE_MEDIA_VIEW_TOGGLE_KEY) return true;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return true;
  return isShareMediaToggleTarget(event.target);
}

function normalizeArtistName(name: string): string {
  return name.trim().toLowerCase();
}

function artistInfoContextFromConfig(config: MediaCardContentConfiguration): ArtistInfoContext {
  return { shortId: config.shortId };
}

/**
 * Whether two artist-info contexts describe the same artist. The entity id
 * decides when both carry one, because every track has its own short id and
 * comparing those would reload the artist column for a track by the same
 * artist. The short id only decides when no entity id is known.
 */
function sameArtistInfoContext(a: ArtistInfoContext, b: ArtistInfoContext): boolean {
  if (a.artistEntityId && b.artistEntityId) return a.artistEntityId === b.artistEntityId;
  return (a.shortId ?? "") === (b.shortId ?? "") && (a.artistEntityId ?? "") === (b.artistEntityId ?? "");
}

function configIdentity(config: MediaCardContentConfiguration): string {
  const shareUrl = "shareUrl" in config ? config.shareUrl : "";
  const shortUrl = "shortUrl" in config ? config.shortUrl : "";
  return [config.type, config.title, config.artist, config.artworkUrl, shareUrl, shortUrl].join("::");
}

/**
 * Formats the Discogs-derived side currently rendered by the turntable for the
 * VFD status row. Album views fall back to Side A because they do not represent
 * one selected track, matching the turntable's label and groove fallback.
 */
function vinylLayoutStatus(config: MediaCardContentConfiguration): string {
  const fallsBackToFirstSide =
    config.type === MediaCardContentTypeValue.Album ||
    (config.type === MediaCardContentTypeValue.Share && !config.album);
  const side =
    sideForTrackTitle(config.vinylLayout, config.title) ??
    (fallsBackToFirstSide ? (config.vinylLayout?.sides[0] ?? null) : null);

  return side ? `SIDE ${side.label} · ${side.tracks.length} TRACKS` : "";
}

interface ShareLayoutProps {
  config: MediaCardContentConfiguration;
  artistName: string;
  artistInfoContext?: ArtistInfoContext;
  animated?: boolean;
  /**
   * Optional back action. When present, a subtle "back" link is rendered
   * above the share cards so users who arrived here from a list view
   * (currently: genre-search discovery) can navigate back to that list
   * without losing it.
   */
  onBack?: () => void;
  /** English label for the back link. Required if `onBack` is given. */
  backLabel?: string;
  /**
   * Pre-built artist column for a Creative Commons album or artist, built from
   * Jamendo. ShareLayout renders it without a fetch for as long as the shown
   * entity carries no `ccJamendoArtistId`. Commercial omits it.
   */
  artistData?: ArtistInfoResponse | null;
  /**
   * The resolver for a clicked popular/similar-track row. Defaults to
   * {@link commercialTrackResolver}; the CC path passes {@link ccTrackResolver}.
   * ShareLayout always resolves in place — it swaps the resolved config (and its
   * `ccInfoContent` / `ccJamendoArtistId`) without navigating or re-mounting.
   */
  trackResolver?: TrackResolver;
  /**
   * English overrides for individual artist-column titles. Commercial omits
   * this and gets the shared defaults; the CC path overrides the wording that
   * differs for Jamendo data.
   */
  labels?: Partial<ArtistCardLabels>;
}

export function ShareLayout(props: ShareLayoutProps) {
  return (
    <ToastProvider>
      <ShareLayoutInner {...props} />
    </ToastProvider>
  );
}

/**
 * The generic in-place track resolve shared by both modes, extracted so
 * `ShareLayoutInner` stays focused. Owns the race hardening (a newer selection
 * supersedes an older in-flight one via a request token + shared AbortController)
 * and the different-album data gate (preload the new cover + audio before swapping
 * so the outgoing record keeps playing until the swap can commit).
 *
 * @param params - Current config/artist context, the injected resolver, and the
 *   share-UI dispatch.
 * @returns The `resolveTrack(track)` handler for artist-column row clicks.
 */
function useTrackResolver(params: {
  currentConfig: MediaCardContentConfiguration;
  currentArtistName: string;
  currentArtistContext: ArtistInfoContext;
  trackResolver: TrackResolver;
  dispatchUi: Dispatch<ShareUiAction>;
}) {
  const { currentConfig, currentArtistName, currentArtistContext, trackResolver, dispatchUi } = params;
  // The controller doubles as the request token. Dropping its identity before
  // aborting also invalidates a resolver that ignores cancellation.
  const resolveAbortRef = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    const current = resolveAbortRef.current;
    resolveAbortRef.current = null;
    current?.abort();
  }, []);
  // Traversal switches the active history entry before Astro replaces this
  // island. An outstanding track must never rewrite the destination entry.
  const cancelOnExit = useEffectEvent(cancel);
  useEffect(() => {
    const onTraverse = () => cancelOnExit();
    window.addEventListener("popstate", onTraverse);
    return () => {
      window.removeEventListener("popstate", onTraverse);
      cancelOnExit();
    };
  }, []);

  return useCallback(
    async (track: ArtistTopTrack) => {
      cancel();
      const controller = new AbortController();
      resolveAbortRef.current = controller;
      const isLatest = () => resolveAbortRef.current === controller;

      const timeout = setTimeout(() => controller.abort(), TRACK_RESOLVE_TIMEOUT_MS);
      let keepResolveLoadingForArtistFetch = false;
      try {
        const update = await trackResolver(track.deezerUrl, {
          signal: controller.signal,
          configType: currentConfig.type,
        });

        // Data gate: for a DIFFERENT album, wait until the new cover and audio are
        // preloaded before swapping the config, so the outgoing record keeps playing
        // until the swap can commit and the animation starts on ready data (never a
        // placeholder). Same album keeps the deck spinning and switches the source
        // seamlessly (MC-111), so it needs no gate.
        if (isLatest() && !sameAlbum(currentConfig, update.config)) {
          await preloadResolvedMedia(update.config, { signal: controller.signal });
        }

        // Commit only if this is still the latest selection: a newer selection aborts
        // this controller (superseding both the resolve and the preload), so a stale
        // resolve never dispatches over the newer one. Nested (not an early return)
        // so the awaits above are not immediately followed by a return guard.
        if (isLatest()) {
          replaceBrowserUrlWithShortUrl(update.shortUrl);
          // Will the artist column actually re-fetch? CC keys the column off
          // `ccJamendoArtistId` (a same-artist popular-track swap fetches nothing);
          // commercial keys off the artist name + narrowing context. Only then do
          // we flip the VFD to loading — otherwise a same-artist swap would show a
          // "loading" status that never clears (no fetch ever settles it).
          const nextCcArtistId = update.config.ccJamendoArtistId ?? "";
          const shouldFetchArtist = nextCcArtistId
            ? nextCcArtistId !== (currentConfig.ccJamendoArtistId ?? "")
            : normalizeArtistName(update.artistName) !== normalizeArtistName(currentArtistName) ||
              !sameArtistInfoContext(update.artistInfoContext ?? {}, currentArtistContext);
          keepResolveLoadingForArtistFetch = shouldFetchArtist;
          if (shouldFetchArtist) dispatchUi({ type: ShareUiActionType.ResolveStarted });
          // The artist column reloads whenever its context object changes, so a
          // same-artist swap keeps the current context rather than handing over
          // an equal one with the new track's short id.
          dispatchUi({
            type: ShareUiActionType.Resolved,
            artistContext: shouldFetchArtist ? update.artistInfoContext : undefined,
            artistName: shouldFetchArtist ? update.artistName : undefined,
            candidate: track.deezerUrl,
            config: update.config,
          });
          if (update.pageTitle) document.title = update.pageTitle;
        }
      } catch (err) {
        // A resolve aborted by a newer selection is not a user-facing error.
        if (controller.signal.aborted) return;
        dispatchUi({ type: ShareUiActionType.ResolveErrorVisible });
        throw err;
      } finally {
        // Only the latest request may clear the loading flag, so a superseded
        // resolve cannot flip the newer one's VFD state.
        if (isLatest() && !keepResolveLoadingForArtistFetch) {
          dispatchUi({ type: ShareUiActionType.ArtistFetchFinished });
        }
        clearTimeout(timeout);
      }
    },
    [cancel, currentArtistContext, currentArtistName, currentConfig, dispatchUi, trackResolver],
  );
}

function ShareLayoutInner({
  config,
  artistName,
  artistInfoContext,
  animated = false,
  onBack,
  backLabel,
  artistData: artistDataProp,
  trackResolver = commercialTrackResolver,
  labels,
}: ShareLayoutProps) {
  // `detectRegion` reads the browser timezone once; memoize so it runs a single
  // time per mount.
  const userRegion = useMemo(() => detectRegion(), []);
  const [shareUiState, dispatchUi] = useReducer(
    shareUiReducer,
    { artistInfoContext, artistName, config },
    initialShareUiState,
  );
  const {
    artistReadyVisible,
    currentArtistContext,
    currentArtistName,
    currentConfig,
    previewStatus,
    resolvedCandidate,
    resolveErrorVisible,
    resolveTriggeredArtistLoad,
    shareMediaView,
    sheetOpen,
  } = shareUiState;
  const nowPlaying = useMemo(
    () => buildNowPlayingTrack(currentConfig, resolvedCandidate, previewStatus),
    [currentConfig, previewStatus, resolvedCandidate],
  );
  // Clears the "resolve triggered a load" UI flag once each artist-info load
  // settles, matching the order the inline fetch effect used.
  const handleArtistFetchSettled = useCallback(() => dispatchUi({ type: ShareUiActionType.ArtistFetchFinished }), []);
  // A Creative Commons album or artist opens with its column pre-built and
  // without a `ccJamendoArtistId`. A row click swaps in a CC track, which has
  // one, and `useTrackResolver` raises the loading status expecting a fetch for
  // that artist. Deciding on the shown config, not the one the page opened with,
  // is what makes that fetch run and settle the status, and the column then
  // shows what the track's own share URL would show.
  const skipArtistFetch = artistDataProp !== undefined && !currentConfig.ccJamendoArtistId;
  const {
    status: artistLoadStatus,
    artistData,
    errorCode: artistErrorCode,
    isLoading,
  } = useArtistInfo({
    artistName: currentArtistName,
    userRegion,
    context: currentArtistContext,
    artistDataProp,
    skipArtistFetch,
    ccJamendoArtistId: currentConfig.ccJamendoArtistId,
    onFetchSettled: handleArtistFetchSettled,
  });
  // Section titles. CC callers can override the wording that differs for
  // Jamendo data. Memoize so the object identity stays stable for the GSAP path.
  const artistLabels = useMemo<ArtistCardLabels>(
    () => ({
      profile: labels?.profile ?? artistCopy.infoTitle,
      popularTracks: labels?.popularTracks ?? artistCopy.popularTracks,
      events: labels?.events ?? artistCopy.upcomingEvents,
      similar: labels?.similar ?? artistCopy.similarArtists,
      profileProvidedBy: labels?.profileProvidedBy ?? artistCopy.profileProvidedBy(artistData?.profile ?? null),
    }),
    [
      artistData?.profile,
      labels?.profile,
      labels?.popularTracks,
      labels?.events,
      labels?.similar,
      labels?.profileProvidedBy,
    ],
  );
  const mounted = useIsClient();
  // Render ONLY the layout that matches the viewport, never both. Before mount
  // (SSR + first client render) both render — the CSS responsive classes hide
  // the wrong one, so there is no flash and SSR/hydration agree. After mount the
  // non-matching layout (a full second media card + the mobile artist sheet, all
  // previously display:none-but-still-recalculated) unmounts, halving the DOM and
  // — critically — the per-frame style recalc the day/night cross-fade triggers.
  // 1080px mirrors `MobileShareLayout`'s `min-[1080px]:hidden` breakpoint.
  const isDesktop = useMediaQuery("(min-width: 1080px)");
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const showDesktop = !mounted || isDesktop;
  const showMobile = !mounted || !isDesktop;
  const {
    requested: coverNudgeRequested,
    onUserPlaybackIntent: handlePlaybackIntent,
    onPlaybackStatusChange: handleCoverNudgePlaybackStatusChange,
    onComplete: finishCoverNudge,
    suppress: suppressNudge,
  } = useCoverNudgeController({ reducedMotion, shareMediaView });
  const toggleMediaView = useCallback(() => {
    suppressNudge();
    dispatchUi({ type: ShareUiActionType.MediaViewToggled });
  }, [suppressNudge]);

  useEffect(() => {
    dispatchUi({
      type: ShareUiActionType.PropsChanged,
      artistContext: artistInfoContext ?? artistInfoContextFromConfig(config),
      artistName,
      config,
      configKey: configIdentity(config),
    });
  }, [artistInfoContext, artistName, config]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreShareMediaViewToggle(event)) return;
      toggleMediaView();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleMediaView]);

  // Restore the persisted media view once after mount. The initial render uses
  // the server's `Cover` default (the server has no localStorage), so the SSR
  // markup and the client's first render match — no hydration mismatch. The
  // pre-paint inline script + the `html[data-share-media-view]` CSS override
  // (animations.css) hold the cover off-screen until this runs, so the
  // turntable view restores without a cover flash.
  useEffect(() => {
    const persisted = readPersistedShareMediaView();
    if (persisted !== ShareMediaView.Cover) {
      dispatchUi({ type: ShareUiActionType.MediaViewRestored, view: persisted });
    }
  }, []);

  // Persist the media view on change. Skips the initial mount so it cannot
  // clobber the persisted value before the restore effect above reads it.
  const mediaViewPersistReadyRef = useRef(false);
  useEffect(() => {
    if (!mediaViewPersistReadyRef.current) {
      mediaViewPersistReadyRef.current = true;
      return;
    }
    persistShareMediaView(shareMediaView);
  }, [shareMediaView]);

  const artistStatusLoading = isLoading || resolveTriggeredArtistLoad;
  useEffect(() => {
    if (artistStatusLoading || artistLoadStatus !== ArtistLoadStatus.Ready) {
      dispatchUi({ type: ShareUiActionType.ArtistReadyHidden });
      return;
    }

    dispatchUi({ type: ShareUiActionType.ArtistReadyVisible });
    const timeout = setTimeout(() => dispatchUi({ type: ShareUiActionType.ArtistReadyHidden }), 6000);
    return () => clearTimeout(timeout);
  }, [artistLoadStatus, artistStatusLoading]);

  useEffect(() => {
    if (!resolveErrorVisible) return;
    const timeout = setTimeout(() => dispatchUi({ type: ShareUiActionType.ResolveErrorHidden }), 6000);
    return () => clearTimeout(timeout);
  }, [resolveErrorVisible]);

  const playingStatus =
    config.mediaKind === MediaKindValue.Song ? audioCopy.statusPlayingSong : audioCopy.statusPlaying;
  const pausedStatus = config.mediaKind === MediaKindValue.Song ? audioCopy.statusPausedSong : audioCopy.statusPaused;
  const vfdStatus = artistStatusLoading
    ? artistCopy.statusLoading
    : resolveErrorVisible
      ? artistCopy.statusResolveError
      : artistLoadStatus === ArtistLoadStatus.Error
        ? artistCopy.statusError(artistErrorCode ?? "ERR")
        : artistLoadStatus === ArtistLoadStatus.Empty
          ? artistCopy.statusEmpty
          : previewStatus === AudioStatus.Playing
            ? playingStatus
            : previewStatus === AudioStatus.Paused
              ? pausedStatus
              : artistReadyVisible
                ? artistCopy.statusReady
                : "";
  const vfdStatusLine =
    artistStatusLoading ||
    resolveErrorVisible ||
    artistLoadStatus === ArtistLoadStatus.Error ||
    artistLoadStatus === ArtistLoadStatus.Empty
      ? vfdStatus
      : [vfdStatus, vinylLayoutStatus(currentConfig)].filter(Boolean).join(" · ");
  const enrichedConfig = useMemo(
    () => ({
      ...currentConfig,
      // Fourth VFD row in SongInfo. Status is orchestrated here because the
      // signals live in different subtrees: artist-row resolve clicks, artist
      // info fetch state, and the preview player. VfdDisplay stays reusable
      // and only receives plain English text.
      statusLine: vfdStatusLine,
      // Exactly as long as the loading status stands: the media card pulses
      // that status and holds the play button while it does.
      artistDataLoading: artistStatusLoading,
    }),
    [artistStatusLoading, currentConfig, vfdStatusLine],
  );

  const openSheet = useCallback(() => {
    sendMusicSignal(CardSignal.ArtistInfo);
    dispatchUi({ type: ShareUiActionType.OpenSheet });
  }, []);
  const closeSheet = useCallback(() => dispatchUi({ type: ShareUiActionType.CloseSheet }), []);
  const handlePreviewStatusChange = useCallback(
    (status: AudioStatus | null) => {
      dispatchUi({ type: ShareUiActionType.PreviewStatusChanged, status });
      handleCoverNudgePlaybackStatusChange(status);
    },
    [handleCoverNudgePlaybackStatusChange],
  );
  useOverlayEscape({ enabled: sheetOpen, onEscape: closeSheet });

  const handleArtistResolveStart = useCallback(() => {
    // A row click only clears a stale resolve error here. The VFD's "loading"
    // status is flipped on by `resolveTrack` itself, and only when the artist
    // actually changes — so a same-artist popular-track swap (which re-fetches
    // nothing) never shows a loading status that would then never clear.
    dispatchUi({ type: ShareUiActionType.ResolveErrorHidden });
  }, []);

  // One generic in-place resolve for both modes: the injected resolver turns the
  // clicked row into a resolved share update, then ShareLayout swaps the
  // config (and its `ccInfoContent` / `ccJamendoArtistId`) via `dispatchUi` and
  // rewrites the address bar — no navigation, no re-mount. Commercial and CC
  // differ only in the resolver, not in this mechanism.
  const resolveTrack = useTrackResolver({
    currentConfig,
    currentArtistName,
    currentArtistContext,
    trackResolver,
    dispatchUi,
  });

  return (
    <CoverNudgeProvider requested={coverNudgeRequested} onComplete={finishCoverNudge}>
      <div className="w-full">
        <ShareBackLink label={backLabel} onBack={onBack} />
        {showDesktop && (
          <DesktopShareLayout
            animated={animated}
            artistData={artistData}
            artistLoadStatus={artistLoadStatus}
            config={enrichedConfig}
            isLoading={isLoading}
            labels={artistLabels}
            mediaViewToggleLabel={shareCopy.toggleMediaView}
            nowPlaying={nowPlaying}
            onArtistResolveStart={handleArtistResolveStart}
            onMediaViewToggle={toggleMediaView}
            onUserPlaybackIntent={handlePlaybackIntent}
            onPreviewStatusChange={handlePreviewStatusChange}
            onTrackResolve={resolveTrack}
            previewStatus={previewStatus}
            shareMediaView={shareMediaView}
            userRegion={userRegion}
          />
        )}
        {showMobile && (
          <MobileShareLayout
            animated={animated}
            config={enrichedConfig}
            label={artistCopy.mobileButton}
            mediaViewToggleLabel={shareCopy.toggleMediaView}
            onMediaViewToggle={toggleMediaView}
            onUserPlaybackIntent={handlePlaybackIntent}
            onOpenSheet={openSheet}
            onPreviewStatusChange={handlePreviewStatusChange}
            previewStatus={previewStatus}
            shareMediaView={shareMediaView}
            showArtistButton={isArtistSheetButtonShown(artistLoadStatus)}
          />
        )}
        {mounted &&
          !isDesktop &&
          createPortal(
            <MobileArtistSheet
              artistData={artistData}
              artistLoadStatus={artistLoadStatus}
              closeLabel={artistCopy.closeInfo}
              isLoading={isLoading}
              labels={artistLabels}
              nowPlaying={nowPlaying}
              onArtistResolveStart={handleArtistResolveStart}
              onClose={closeSheet}
              onTrackResolve={resolveTrack}
              open={sheetOpen}
              userRegion={userRegion}
            />,
            document.body,
          )}
      </div>
    </CoverNudgeProvider>
  );
}
