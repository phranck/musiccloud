import { navigate } from "astro:transitions/client";
import { type MouseEvent, useCallback, useRef } from "react";
import { type ArtistInfoContext, ShareLayout } from "@/components/share/ShareLayout";
import { ShareSearchHeader } from "@/components/share/ShareSearchHeader";
import { ShareSupportPrompt } from "@/components/share/ShareSupportPrompt";
import { useOverlayEscape } from "@/hooks/useOverlayEscape";
import type { SupportPromptSlotData } from "@/lib/support/support-prompts";
import { ResolveMode } from "@/lib/types/app";
import type { ShareContentConfiguration } from "@/lib/types/media-card";

interface SharePageShellProps {
  config: ShareContentConfiguration;
  artistName: string;
  artistInfoContext?: ArtistInfoContext;
  /** The short id of this share page, which the support prompts count visits by. */
  shareId: string;
  /** The support prompts for a share page, already loaded on the server. */
  supportPrompts: SupportPromptSlotData;
}

export function SharePageShell({
  config,
  artistName,
  artistInfoContext,
  shareId,
  supportPrompts,
}: SharePageShellProps) {
  const navigated = useRef(false);

  const navigateHome = useCallback(() => {
    if (navigated.current) return;
    navigated.current = true;
    try {
      window.sessionStorage.setItem("mc:focusHero", "1");
    } catch {
      // sessionStorage can be unavailable in private or locked-down contexts.
    }
    navigate("/");
  }, []);

  useOverlayEscape({ enabled: true, onEscape: navigateHome });

  const handleLogoClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateHome();
    },
    [navigateHome],
  );

  return (
    <main id="main-content" className="flex-1 flex flex-col items-center px-4 sm:px-6 pt-content-safe pb-12">
      <ShareSearchHeader initialMode={ResolveMode.Commercial} onLogoClick={handleLogoClick} />
      <ShareSupportPrompt shareId={shareId} supportPrompts={supportPrompts} />
      {/* `animate-fade-in` stays CSS deliberately (MC-029 Task 2.5 exception):
          this island is client:load in the synchronous document, so the share
          enter plays from the initial HTML before hydration. A GSAP entrance
          would delay it and double-play after hydration. */}
      <div className="w-full animate-fade-in">
        <ShareLayout config={config} artistName={artistName} artistInfoContext={artistInfoContext} />
      </div>
    </main>
  );
}
