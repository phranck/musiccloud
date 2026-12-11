import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act, type ReactNode, useRef } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareLayout } from "@/components/share/ShareLayout";
import { ShareMediaView } from "@/components/share/ShareMediaView.types";
import { useCoverNudge } from "@/hooks/useCoverNudge";
import { COVER_NUDGE_SUPPRESSED_KEY, COVER_NUDGE_VISITS_KEY } from "@/lib/share/cover-nudge-state";
import { MediaCardContentTypeValue, type ShareContentConfiguration } from "@/lib/types/media-card";
import { createLocalStorageMock } from "@/test/localStorageMock";

vi.mock("@/components/cards/SongInfo", () => ({
  SongInfo: ({
    shareMediaView,
    previewStatus,
    statusLine,
    statusPulsing,
    title,
    mediaViewToggleLabel,
    onMediaViewToggle,
  }: {
    shareMediaView?: string;
    previewStatus?: string | null;
    statusLine?: string;
    statusPulsing?: boolean;
    title: string;
    mediaViewToggleLabel?: string;
    onMediaViewToggle?: () => void;
  }) => {
    const screenRef = useRef<HTMLButtonElement>(null);
    useCoverNudge({
      screenRef,
      mediaView: shareMediaView === ShareMediaView.Turntable ? ShareMediaView.Turntable : ShareMediaView.Cover,
      enabled: true,
    });
    return (
      <button
        ref={screenRef}
        aria-label={mediaViewToggleLabel}
        data-testid="song-info-props"
        data-media-view-toggle="true"
        data-media-view={shareMediaView}
        data-preview-status={previewStatus ?? "none"}
        data-status-line={statusLine ?? ""}
        data-status-pulsing={String(statusPulsing ?? false)}
        onClick={onMediaViewToggle}
        type="button"
      >
        <span data-media-stage="cover" />
        {title}
      </button>
    );
  },
}));

// The analyzer slot is replaced by a probe of the turntable hub, so the test
// reads the playback lock the share view hands the player without rendering
// the transport and its canvas.
vi.mock("@/components/turntable/TurntableAnalyzerSlot", async () => {
  const { useTurntablePlayer } = await import("@/components/turntable/TurntablePlayerContext");
  return {
    TurntableAnalyzerSlot: () => (
      <div data-testid="playback-lock" data-locked={String(useTurntablePlayer().isPlaybackLocked)} />
    ),
  };
});

// The column is a stub that resolves one fixed row when clicked, so a test can
// drive an in-place track swap without rendering the artist lists.
vi.mock("@/components/share/AnimatedArtistColumn", () => ({
  AnimatedArtistColumn: ({ onTrackResolve }: { onTrackResolve: (track: unknown) => Promise<void> }) => (
    <button
      data-testid="artist-column"
      onClick={() =>
        void onTrackResolve({ title: "Moment's Notice", artists: ["John Coltrane"], deezerUrl: "deezer:moment" })
      }
      type="button"
    />
  ),
}));

vi.mock("@/components/share/MobileArtistSheet", () => ({
  MobileArtistSheet: () => null,
}));

vi.mock("@/components/cards/ServicesCard", () => ({
  ServicesCard: () => <div data-testid="services-card" />,
}));

vi.mock("@/components/cards/EmbossedCard", () => ({
  EmbossedCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

/**
 * Whether the mocked artist-info load is still running, and every context the
 * column was asked to load for; both reset after each test.
 */
const artistInfoLoad = vi.hoisted(() => ({ isLoading: false, contexts: [] as unknown[] }));

vi.mock("@/hooks/useArtistInfo", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useArtistInfo")>();
  return {
    ...actual,
    useArtistInfo: ({ context }: { context: unknown }) => {
      artistInfoLoad.contexts.push(context);
      // A ready column has content; the desktop layout shows none without it.
      return {
        artistData: { artistName: "", topTracks: [], profile: {}, events: [], similarArtistTracks: [] },
        errorCode: null,
        isLoading: artistInfoLoad.isLoading,
        status: artistInfoLoad.isLoading ? actual.ArtistLoadStatus.Loading : actual.ArtistLoadStatus.Ready,
      };
    },
  };
});

const SHARE_CONFIG: ShareContentConfiguration = {
  type: MediaCardContentTypeValue.Share,
  title: "Blue Train",
  artist: "John Coltrane",
  album: "Blue Train",
  artworkUrl: "/covers/blue-train.jpg",
  platforms: [],
  platformsLabel: "Platforms",
  previewUrl: "/preview.mp3",
  shortUrl: "https://musiccloud.local/s/blue",
  shortId: "blue",
};

function renderShareLayout(extra?: ReactNode) {
  return render(
    <>
      {extra}
      <ShareLayout config={SHARE_CONFIG} artistName="John Coltrane" animated={false} />
    </>,
  );
}

function mediaViews() {
  return screen.getAllByTestId("song-info-props").map((node) => node.getAttribute("data-media-view"));
}

function expectMediaView(view: string) {
  expect(mediaViews()).toEqual([view]);
}

beforeEach(() => {
  delete document.documentElement.dataset.shareMediaView;
  vi.stubGlobal("localStorage", createLocalStorageMock());
  // jsdom has no matchMedia. Stub it so useMediaQuery resolves a viewport: the
  // min-width (desktop) query matches, everything else (reduced-motion, etc.)
  // does not — so ShareLayout renders ONLY the desktop layout, never both.
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: query.includes("min-width"),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  artistInfoLoad.isLoading = false;
  artistInfoLoad.contexts = [];
  vi.useRealTimers();
  delete document.documentElement.dataset.shareMediaView;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ShareLayout media view toggle", () => {
  it("shows the rendered Discogs side and its track count in the VFD status", async () => {
    render(
      <ShareLayout
        config={{
          ...SHARE_CONFIG,
          vinylLayout: {
            discogsReleaseId: "10013707",
            sides: [
              {
                label: "A",
                tracks: [
                  { durationMs: 664000, position: "A1", title: "Moment Of Truth" },
                  { durationMs: 322000, position: "A2", title: "Blue Train" },
                ],
              },
            ],
          },
        }}
        artistName="John Coltrane"
        animated={false}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("song-info-props")).toHaveAttribute(
        "data-status-line",
        "ARTIST DATA READY · SIDE A · 2 TRACKS",
      ),
    );
  });

  it("pulses the VFD status and locks playback while the artist data loads, and only then", async () => {
    artistInfoLoad.isLoading = true;
    const { rerender } = renderShareLayout();

    const statusRow = screen.getByTestId("song-info-props");
    expect(statusRow).toHaveAttribute("data-status-line", "ARTIST DATA LOADING...");
    expect(statusRow).toHaveAttribute("data-status-pulsing", "true");
    expect(screen.getByTestId("playback-lock")).toHaveAttribute("data-locked", "true");

    artistInfoLoad.isLoading = false;
    rerender(<ShareLayout config={SHARE_CONFIG} artistName="John Coltrane" animated={false} />);

    await waitFor(() =>
      expect(screen.getByTestId("song-info-props")).toHaveAttribute("data-status-line", "ARTIST DATA READY"),
    );
    expect(screen.getByTestId("song-info-props")).toHaveAttribute("data-status-pulsing", "false");
    expect(screen.getByTestId("playback-lock")).toHaveAttribute("data-locked", "false");
  });

  /**
   * The column reloads whenever its context changes. A track by the same artist
   * has its own short id, so handing that over would blur the column and lock
   * play again for data that is already on screen.
   */
  it("keeps the artist context when a row resolves to a track by the same artist", async () => {
    const trackResolver = vi.fn().mockResolvedValue({
      shortUrl: "https://musiccloud.local/s/moment",
      config: { ...SHARE_CONFIG, title: "Moment's Notice", shortUrl: "https://musiccloud.local/s/moment" },
      artistName: "John Coltrane",
      artistInfoContext: { shortId: "moment", artistEntityId: "coltrane" },
    });
    render(
      <ShareLayout
        config={SHARE_CONFIG}
        artistName="John Coltrane"
        artistInfoContext={{ shortId: "blue", artistEntityId: "coltrane" }}
        animated={false}
        trackResolver={trackResolver}
      />,
    );

    fireEvent.click(screen.getByTestId("artist-column"));
    await waitFor(() => expect(screen.getByTestId("song-info-props")).toHaveTextContent("Moment's Notice"));

    expect(new Set(artistInfoLoad.contexts)).toEqual(new Set([{ shortId: "blue", artistEntityId: "coltrane" }]));
    expect(artistInfoLoad.contexts.at(-1)).toBe(artistInfoLoad.contexts[0]);
  });

  it("renders only the viewport-matching layout, never both", () => {
    renderShareLayout();
    // Desktop viewport (matchMedia min-width matches) → exactly one media card,
    // not one per layout. The non-matching layout must not be in the DOM.
    expect(screen.getAllByTestId("song-info-props")).toHaveLength(1);
  });

  it("starts in cover view and toggles the active layout's media props with P", () => {
    renderShareLayout();

    expectMediaView("cover");

    fireEvent.keyDown(window, { key: "p" });
    expectMediaView("turntable");

    fireEvent.keyDown(window, { key: "P" });
    expectMediaView("cover");
  });

  it("toggles the active media view when the visible cover or turntable surface is clicked", () => {
    renderShareLayout();

    expectMediaView("cover");
    fireEvent.click(screen.getByRole("button", { name: "Toggle cover and turntable view" }));
    expectMediaView("turntable");

    fireEvent.click(screen.getByRole("button", { name: "Toggle cover and turntable view" }));
    expectMediaView("cover");
  });

  it("keeps the P shortcut active while the clickable media surface has focus", () => {
    renderShareLayout();
    const surface = screen.getByRole("button", { name: "Toggle cover and turntable view" });
    surface.focus();

    fireEvent.keyDown(surface, { key: "p" });

    expectMediaView("turntable");
  });

  it("restores and persists the selected media view", () => {
    window.localStorage.setItem("musiccloud:share-media-view", "turntable");

    renderShareLayout();

    expectMediaView("turntable");
    expect(document.documentElement.dataset.shareMediaView).toBe("turntable");

    fireEvent.keyDown(window, { key: "p" });

    expectMediaView("cover");
    expect(window.localStorage.getItem("musiccloud:share-media-view")).toBe("cover");
    expect(document.documentElement.dataset.shareMediaView).toBe("cover");
  });

  it("does not toggle from editable or modified keydown targets", () => {
    renderShareLayout(
      <>
        <input data-testid="search-input" />
        <button data-testid="plain-button" type="button">
          button
        </button>
        <a data-testid="plain-link" href="/">
          Musiccloud home
        </a>
        <div contentEditable data-testid="editable" suppressContentEditableWarning>
          editable
        </div>
      </>,
    );

    expectMediaView("cover");

    fireEvent.keyDown(screen.getByTestId("search-input"), { key: "p" });
    fireEvent.keyDown(screen.getByTestId("plain-button"), { key: "p" });
    fireEvent.keyDown(screen.getByTestId("plain-link"), { key: "p" });
    fireEvent.keyDown(screen.getByTestId("editable"), { key: "p" });
    fireEvent.keyDown(window, { ctrlKey: true, key: "p" });
    fireEvent.keyDown(window, { key: "p", repeat: true });

    expectMediaView("cover");
  });

  it("registers one visit when SSR hydration includes both responsive layouts", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.innerHTML = renderToString(<ShareLayout config={SHARE_CONFIG} artistName="John Coltrane" />);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, <ShareLayout config={SHARE_CONFIG} artistName="John Coltrane" />);
      });

      await waitFor(() => expect(window.localStorage.getItem(COVER_NUDGE_VISITS_KEY)).toBe("1"));
    } finally {
      await act(async () => root?.unmount());
      container.remove();
    }
  });

  it("does not consume another visit when the breakpoint changes", async () => {
    let desktop = true;
    let notifyMediaChange: (() => void) | undefined;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        get matches() {
          return query.includes("min-width") ? desktop : false;
        },
        addEventListener: vi.fn((_event: string, listener: () => void) => {
          notifyMediaChange = listener;
        }),
        removeEventListener: vi.fn(),
      })),
    );

    renderShareLayout();
    await waitFor(() => expect(window.localStorage.getItem(COVER_NUDGE_VISITS_KEY)).toBe("1"));

    await act(async () => {
      desktop = false;
      notifyMediaChange?.();
    });

    expect(window.localStorage.getItem(COVER_NUDGE_VISITS_KEY)).toBe("1");
  });

  it("permanently suppresses the nudge when P toggles the media view", () => {
    renderShareLayout();

    fireEvent.keyDown(window, { key: "p" });

    expect(window.localStorage.getItem(COVER_NUDGE_SUPPRESSED_KEY)).toBe("1");
  });
});
