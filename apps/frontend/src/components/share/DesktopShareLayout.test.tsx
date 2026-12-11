import type { ArtistInfoResponse } from "@musiccloud/shared";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ArtistInfoStatus } from "@/components/artist/artistPanelTypes";
import { DesktopShareLayout } from "@/components/share/DesktopShareLayout";
import { MediaCardContentTypeValue, type ShareContentConfiguration } from "@/lib/types/media-card";

vi.mock("@/components/cards/MediaSummaryCard", () => ({ MediaSummaryCard: () => <div data-testid="media" /> }));
vi.mock("@/components/cards/ServicesCard", () => ({ ServicesCard: () => <div data-testid="services" /> }));
vi.mock("@/components/cards/CcInfoCard", () => ({ CcInfoCard: () => <div data-testid="cc-info" /> }));
vi.mock("@/components/share/AnimatedArtistColumn", () => ({
  AnimatedArtistColumn: () => <div data-testid="artist-column" />,
}));
vi.mock("@/components/share/TwoColumnResultGrid", () => ({
  TwoColumnResultGrid: ({ left, right }: { left: ReactNode; right: ReactNode | null }) => (
    <div>
      {left}
      {right}
    </div>
  ),
}));

const SHARE_CONFIG: ShareContentConfiguration = {
  type: MediaCardContentTypeValue.Share,
  title: "Everybody Loves The Partys",
  artist: "Juanitos",
  artworkUrl: "",
  platforms: [],
  platformsLabel: "",
  shortUrl: "https://musiccloud.local/cc-track",
};

const EMPTY_ARTIST: ArtistInfoResponse = {
  artistName: "Juanitos",
  topTracks: [],
  profile: null,
  events: [],
  similarArtistTracks: [],
};

function renderLayout(
  config: ShareContentConfiguration,
  artistData: ArtistInfoResponse | null = null,
  artistLoadStatus: ArtistInfoStatus = "ready",
) {
  render(
    <DesktopShareLayout
      animated={false}
      artistData={artistData}
      artistLoadStatus={artistLoadStatus}
      config={config}
      isLoading={false}
      labels={{} as never}
      mediaViewToggleLabel=""
      nowPlaying={null}
      onArtistResolveStart={() => {}}
      onMediaViewToggle={() => {}}
      onPreviewStatusChange={() => {}}
      onTrackResolve={async () => {}}
      previewStatus={null}
      shareMediaView="cover"
      userRegion="AT"
    />,
  );
}

describe("DesktopShareLayout cards", () => {
  /**
   * A Creative Commons track lists Jamendo in the services card like any other
   * result, and its license and download card comes in addition to it.
   */
  it("shows the services card and the CC card for a Creative Commons track", () => {
    renderLayout({ ...SHARE_CONFIG, ccInfoContent: {} as ShareContentConfiguration["ccInfoContent"] });

    expect(screen.getByTestId("services")).toBeTruthy();
    expect(screen.getByTestId("cc-info")).toBeTruthy();
  });

  it("shows only the services card for any other result", () => {
    renderLayout(SHARE_CONFIG);

    expect(screen.getByTestId("services")).toBeTruthy();
    expect(screen.queryByTestId("cc-info")).toBeNull();
  });
});

describe("DesktopShareLayout artist column", () => {
  it("leaves the column out while a first load runs", () => {
    renderLayout(SHARE_CONFIG, null, "loading");

    expect(screen.queryByTestId("artist-column")).toBeNull();
  });

  it("leaves the column out for an artist without info", () => {
    renderLayout(SHARE_CONFIG, EMPTY_ARTIST, "empty");

    expect(screen.queryByTestId("artist-column")).toBeNull();
  });

  it("shows the column once there is content", () => {
    renderLayout(SHARE_CONFIG, { ...EMPTY_ARTIST, events: [{} as ArtistInfoResponse["events"][number]] }, "ready");

    expect(screen.getByTestId("artist-column")).toBeTruthy();
  });
});
