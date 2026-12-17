import type { NavItem } from "@musiccloud/shared";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CandleHeadroom, HangingStarRoom } from "@/components/christmas/ChristmasRoom";
import { ChristmasSky } from "@/components/christmas/ChristmasSky";
import { CcShareResult } from "@/components/landing/CcShareResult";
import { HeroInput } from "@/components/landing/HeroInput";
import { LandingLogoBlock } from "@/components/landing/LandingLogoBlock";
import { LandingPageErrorAlert } from "@/components/landing/LandingPageErrorAlert";
import { LandingSupportPrompt } from "@/components/landing/LandingSupportPrompt";
import { LiveExampleTeaser } from "@/components/landing/LiveExampleTeaser";
import { ResolveModeSwitcher } from "@/components/landing/ResolveModeSwitcher";
import { ShareResult } from "@/components/landing/ShareResult";
import { ShareResultPlaceholder } from "@/components/landing/ShareResultPlaceholder";
import { AppFooter } from "@/components/layout/AppFooter";
import { ShareSearchHeader } from "@/components/share/ShareSearchHeader";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { DialogProvider } from "@/context/DialogContext";
import { discoveryCopy } from "@/copy/discovery";
import { landingCopy } from "@/copy/landing";
import { useAppState } from "@/hooks/useAppState";
import { useChristmasHero } from "@/hooks/useChristmasHero";
import { useDeferredResultReveal } from "@/hooks/useDeferredResultReveal";
import { useGenreSearchParam } from "@/hooks/useGenreSearchParam";
import { useHeroFieldFlip } from "@/hooks/useHeroFieldFlip";
import { useResultExit } from "@/hooks/useResultExit";
import { useSearchFieldReturn } from "@/hooks/useSearchFieldReturn";
import { useToast } from "@/hooks/useToast";
import { genreSignal, sendMusicSignal } from "@/lib/analytics/umami";
import {
  loadDisambiguationPanel,
  loadGenreBrowseGrid,
  loadGenreSearchResults,
  loadToast,
  preloadResolveResultRuntime,
} from "@/lib/preload/resultRuntime";
import { buildGenreQuery, GENRE_BROWSE_QUERY } from "@/lib/resolve/genre-query";
import { getResolveMode, subscribeResolveMode } from "@/lib/resolve/resolveMode";
import { buildActiveShareSelection } from "@/lib/share/share-view";
import type { SupportPromptSlotData } from "@/lib/support/support-prompts";
import { AppStateType, type CcResult, InputState, ResolveMode } from "@/lib/types/app";
import { cn } from "@/lib/utils";

// Lazy-loaded panels — only pulled into the bundle when the user needs them.
// Fallback is `null` because each is only rendered behind a visibility flag anyway.
const DisambiguationPanel = lazy(loadDisambiguationPanel);
const GenreBrowseGrid = lazy(loadGenreBrowseGrid);
const GenreSearchResults = lazy(loadGenreSearchResults);
const Toast = lazy(loadToast);

const EMPTY_NAV_ITEMS: NavItem[] = [];

interface LandingPageProps {
  exampleShortId?: string | null;
  /** CC track short id for the live-example link in Creative-Commons mode. */
  ccExampleShortId?: string | null;
  footerNav?: NavItem[];
  /**
   * Whether to render the in-page footer. The homepage renders it; routes that
   * already provide their own footer (e.g. the `/[shortId]` content-overlay
   * shell, which has its own `DeferredFooter`) pass false to avoid a duplicate.
   */
  showFooter?: boolean;
  /**
   * The support prompts for the landing page, already loaded on the server.
   *
   * Handed to the page rather than placed under it, because the ask belongs in
   * the flow directly under the search field, above the live example. Absent
   * where a page carries no ask, such as the content-overlay shell.
   */
  supportPrompts?: SupportPromptSlotData;
}

function selectGenreTile(
  name: string,
  genres: import("@musiccloud/shared").ApiGenreTile[],
  setInputValue: (next: string) => void,
  handleSubmit: (query: string) => Promise<void>,
): void {
  sendMusicSignal(genreSignal(name, genres.find((g) => g.name === name)?.displayName));
  const query = buildGenreQuery(name);
  setInputValue(query);
  void handleSubmit(query);
}

/** Restored rows take focus inside their lazy panel once it has mounted. */
function focusPanel(panel: HTMLDivElement | null) {
  panel?.focus();
}

function usePreloadResults(loading: boolean) {
  useEffect(() => {
    if (!loading) return;

    const frame = window.requestAnimationFrame(() => {
      preloadResolveResultRuntime();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [loading]);
}

function LandingPageInner({
  exampleShortId = null,
  ccExampleShortId = null,
  footerNav = EMPTY_NAV_ITEMS,
  showFooter = true,
  supportPrompts,
}: LandingPageProps) {
  // Resolve mode (commercial | cc) from the shared persistent store. SSR and the
  // pre-init client snapshot both fall back to the commercial default so first
  // paint and hydration agree; the stored mode reconciles right after hydration.
  const mode = useSyncExternalStore(subscribeResolveMode, getResolveMode, () => ResolveMode.Commercial);

  // The live-example link points at a CC track in CC mode, else a commercial
  // track; falls back to the commercial example when no CC example exists yet.
  const activeExampleShortId = mode === ResolveMode.Cc && ccExampleShortId ? ccExampleShortId : exampleShortId;

  const searchFieldRef = useRef<HTMLDivElement>(null);

  const {
    state,
    position,
    active,
    resolved,
    candidates,
    selectedCandidateId,
    genreBrowseGenres,
    genreSearchPayload,
    selectedGenreResultId,
    canGoBack,
    errorMessage,
    showCompact,
    isClearing,
    isDisambiguating,
    isGenreBrowsing,
    isGenreSearching,
    isGenreSearchLoading,
    handleSubmit,
    handleSelectCandidate,
    handleSelectGenreResult,
    handleBack,
    handleClear,
  } = useAppState(mode);

  const [inputValue, setInputValue] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const resetInputValue = useCallback(() => setInputValue(""), []);
  const { isReturning, isFieldReturnStaging, armFieldReturn, handleCancelWithReturn, handleClearSlideOutComplete } =
    useSearchFieldReturn(searchFieldRef, { showCompact, onClear: handleClear, onResetInput: resetInputValue });
  useHeroFieldFlip(searchFieldRef, { showCompact, isReturning });
  const toast = useToast();
  // A genre link from a page without its own search flow lands here with
  // `?genre=<name>`; this runs that search on mount.
  useGenreSearchParam(handleSubmit, setInputValue);

  // Wait for the persisted mode before consuming a direct share search. Keep
  // Astro's navigation fields intact and remove the query before any fetch.
  useEffect(() => {
    if (mode !== getResolveMode() || window.location.pathname !== "/") return;
    const { shareSearch, ...navigation } = window.history.state ?? {};
    if (typeof shareSearch !== "string" || !shareSearch.trim()) return;
    window.history.replaceState(navigation, "");
    setInputValue(shareSearch);
    void handleSubmit(shareSearch);
  }, [mode, handleSubmit]);

  // Memoized so a stable element identity reaches HeroInput's `leadingControl`.
  const heroLeadingControl = useMemo(
    () => (showCompact ? undefined : <ResolveModeSwitcher mode={mode} />),
    [showCompact, mode],
  );

  const christmas = useChristmasHero(showCompact);

  const baseInputState: InputState =
    isDisambiguating || isClearing || isGenreBrowsing || isGenreSearching
      ? InputState.Idle
      : state.type === AppStateType.Result
        ? InputState.Success
        : (state.type as InputState);
  const inputState = baseInputState === InputState.Idle && isFocused ? InputState.Focused : baseInputState;

  // Hold the share-result reveal until the hero's spinning disc has slid out.
  const { discExitPending, onLoadingExitComplete: handleLoadingExitComplete } = useDeferredResultReveal(
    active,
    inputState,
  );

  // Sync input value when back-navigation restores a previous screen.
  useEffect(() => {
    if (state.type === AppStateType.Disambiguation && position) {
      setInputValue(state.query);
    } else if (state.type === AppStateType.GenreSearch || state.type === AppStateType.GenreSearchLoading) {
      setInputValue(state.payload.query);
    } else if (state.type === AppStateType.GenreBrowse) {
      setInputValue(GENRE_BROWSE_QUERY);
    }
  }, [state, position]);

  const resultsPanelRef = useRef<HTMLDivElement>(null);
  const focusActive =
    state.type === AppStateType.Result ? state.active : state.type === AppStateType.CcResult ? state.ccActive : null;
  useEffect(() => {
    if (focusActive) resultsPanelRef.current?.focus();
  }, [focusActive]);

  // Creative-Commons result: a self-contained state branch (no `active`,
  // no `resolved`) carrying just the CC track. Rendered through its own
  // single-column view, sharing the result-page framing (top-aligned, logo
  // home link) with the commercial share view.
  const ccActive: CcResult | null = state.type === AppStateType.CcResult ? state.ccActive : null;
  const isCcResultView = ccActive !== null;

  const { handleShareLogoClick, returnToField } = useResultExit({
    showCompact,
    showsResult: !!active || isCcResultView,
    armFieldReturn,
    resetInput: resetInputValue,
    clearSearch: handleClear,
  });

  usePreloadResults(state.type === AppStateType.Loading);

  const { activeShareView, activeShareConfig, activeArtistName } = buildActiveShareSelection(resolved, active);
  const header = (
    <ShareSearchHeader
      initialMode={isCcResultView ? ResolveMode.Cc : ResolveMode.Commercial}
      onLogoClick={handleShareLogoClick}
      search={{ value: inputValue, onChange: setInputValue, onSubmit: handleSubmit }}
    />
  );
  const isSharePageView = !!(activeShareConfig && active && !discExitPending);

  return (
    <>
      <LandingPageErrorAlert message={errorMessage} onDismiss={handleClear} />
      {christmas.isSeason && !isSharePageView && !isCcResultView && <ChristmasSky />}

      <div
        className={cn(
          "flex-1 flex flex-col items-center px-4 transition-colors duration-700 relative",
          christmas.pageClassName,
        )}
      >
        <div
          className={`flex-1 flex flex-col items-center w-full ${
            isSharePageView || isCcResultView ? "justify-start pt-content-safe pb-12" : "justify-center"
          }`}
        >
          {/* During return-flip staging the (invisible, pre-paint) idle branch
              must render so the field's compact position is measurable — see
              the staging layout effect. */}
          {ccActive ? (
            <CcShareResult
              ccActive={ccActive}
              header={header}
              resultsPanelRef={resultsPanelRef}
              canGoBack={canGoBack}
              handleBack={handleBack}
            />
          ) : activeShareConfig && active && !isFieldReturnStaging && !discExitPending ? (
            <ShareResult
              activeArtistName={activeArtistName}
              activeShareConfig={activeShareConfig}
              artistInfoContext={activeShareView?.artistInfoContext}
              backLabel={discoveryCopy.genreSearch.backToResults}
              canGoBack={canGoBack}
              handleBack={handleBack}
              onClearSlideOutComplete={handleClearSlideOutComplete}
              header={header}
              isClearing={isClearing}
              resultsPanelRef={resultsPanelRef}
            />
          ) : (
            <>
              <LandingLogoBlock isReturning={isReturning} showCompact={showCompact} />

              {christmas.showsRoom && <CandleHeadroom opening={christmas.isArriving} />}

              <div
                ref={searchFieldRef}
                data-resolve-mode={
                  state.type === AppStateType.Disambiguation ? state.mode : (genreSearchPayload?.mode ?? mode)
                }
                className="w-full flex items-center justify-center"
              >
                <HeroInput
                  value={inputValue}
                  onChange={setInputValue}
                  onSubmit={handleSubmit}
                  onClear={returnToField}
                  onFocus={() => setIsFocused(true)}
                  onBlur={() => setIsFocused(false)}
                  state={discExitPending ? InputState.Loading : inputState}
                  compact={showCompact}
                  leadingControl={heroLeadingControl}
                  decoration={christmas.decoration}
                  requestDiscExit={discExitPending}
                  onLoadingExitComplete={handleLoadingExitComplete}
                />
              </div>

              {christmas.showsRoom && <HangingStarRoom opening={christmas.isArriving} />}

              {!showCompact && supportPrompts && <LandingSupportPrompt supportPrompts={supportPrompts} />}

              {!showCompact && activeExampleShortId && (
                <div className="mt-4 flex justify-center" data-resolve-mode={mode}>
                  <LiveExampleTeaser
                    exampleShortId={activeExampleShortId}
                    label={landingCopy.exampleLink}
                    teaser={landingCopy.exampleTeaser}
                    visible={
                      state.type !== AppStateType.Loading &&
                      !discExitPending &&
                      !candidates &&
                      !genreBrowseGenres &&
                      !genreSearchPayload
                    }
                  />
                </div>
              )}

              {candidates && candidates.length > 0 && (
                <div
                  ref={position || selectedCandidateId ? undefined : focusPanel}
                  tabIndex={-1}
                  className="outline-none w-full"
                >
                  <Suspense fallback={null}>
                    <DisambiguationPanel
                      candidates={candidates}
                      position={position}
                      onSelect={handleSelectCandidate}
                      onCancel={handleCancelWithReturn}
                      selectedId={selectedCandidateId}
                      loading={state.type === AppStateType.DisambiguationLoading}
                    />
                  </Suspense>
                </div>
              )}

              {genreBrowseGenres && (
                <Suspense fallback={null}>
                  <GenreBrowseGrid
                    genres={genreBrowseGenres}
                    onSelect={(name) => selectGenreTile(name, genreBrowseGenres, setInputValue, handleSubmit)}
                  />
                </Suspense>
              )}

              {genreSearchPayload && (
                <Suspense fallback={null}>
                  <GenreSearchResults
                    ref={position || selectedGenreResultId ? undefined : focusPanel}
                    position={position}
                    results={genreSearchPayload.results}
                    queryDetails={genreSearchPayload.queryDetails}
                    warnings={genreSearchPayload.warnings}
                    onSelect={handleSelectGenreResult}
                    onCancel={handleCancelWithReturn}
                    onBack={canGoBack ? handleBack : undefined}
                    selectedId={selectedGenreResultId}
                    loading={isGenreSearchLoading}
                  />
                </Suspense>
              )}

              {(state.type === AppStateType.Loading || discExitPending) && showCompact && (
                <div className="mt-6 sm:mt-8 w-full">
                  <ShareResultPlaceholder />
                </div>
              )}
            </>
          )}
        </div>

        {/* Mounted once there is a message, so the server render never waits for the
            lazy toast. A suspended server render would finish the toast's boundary
            with an inline script the content policy cannot name. */}
        {toast.state.message && (
          <Suspense fallback={null}>
            <Toast
              message={toast.state.message}
              variant={toast.state.variant}
              visible={toast.state.visible}
              onDismiss={toast.dismiss}
            />
          </Suspense>
        )}
      </div>

      {showFooter && <AppFooter navItems={footerNav} />}
    </>
  );
}

export function LandingPage({
  exampleShortId = null,
  ccExampleShortId = null,
  footerNav = EMPTY_NAV_ITEMS,
  showFooter = true,
  supportPrompts,
}: LandingPageProps = {}) {
  return (
    <ErrorBoundary>
      <DialogProvider>
        <LandingPageInner
          exampleShortId={exampleShortId}
          ccExampleShortId={ccExampleShortId}
          footerNav={footerNav}
          showFooter={showFooter}
          supportPrompts={supportPrompts}
        />
      </DialogProvider>
    </ErrorBoundary>
  );
}
