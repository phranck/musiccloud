import type { ArtistProfile } from "@musiccloud/shared";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArtistProfileSection } from "@/components/artist/ArtistProfileSection";
import { artistCopy } from "@/copy/artist";

const ARTICLE_URL = "https://en.wikipedia.org/wiki/Radiohead";

const PROFILE: ArtistProfile = {
  imageUrl: null,
  genres: ["alternative rock"],
  popularity: null,
  followers: 4142203,
  bioSummary: "Radiohead are an English rock band formed in Abingdon, Oxfordshire, in 1985.",
  bioUrl: ARTICLE_URL,
  scrobbles: null,
  similarArtists: ["Thom Yorke"],
};

describe("ArtistProfileSection", () => {
  it("shows the fan count as the only figure", () => {
    render(<ArtistProfileSection profile={{ ...PROFILE, scrobbles: 123456789 }} />);

    expect(screen.getByText(`4.1M ${artistCopy.fanCount}`)).not.toBeNull();
    expect(screen.queryByText(/Plays/)).toBeNull();
  });

  it("ends the biography with a link to its Wikipedia article and the license", () => {
    render(<ArtistProfileSection profile={PROFILE} />);

    const link = screen.getByRole("link", { name: artistCopy.bioSource });
    expect(link.getAttribute("href")).toBe(ARTICLE_URL);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.parentElement?.textContent).toBe(` (${artistCopy.bioSource}, ${artistCopy.bioLicense})`);
  });

  it("shows no source for a biography without an article address", () => {
    render(<ArtistProfileSection profile={{ ...PROFILE, bioUrl: null }} />);

    expect(screen.getByText(PROFILE.bioSummary ?? "")).not.toBeNull();
    expect(screen.queryByRole("link", { name: artistCopy.bioSource })).toBeNull();
  });
});
