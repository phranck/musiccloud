import { navigate } from "astro:transitions/client";
import { type MouseEvent, useMemo, useState } from "react";
import { HeroInput } from "@/components/landing/HeroInput";
import { ResolveModeSwitcher } from "@/components/landing/ResolveModeSwitcher";
import { ShareLogoHeader } from "@/components/share/ShareLogoHeader";
import { setResolveMode } from "@/lib/resolve/resolveMode";
import { InputState, type ResolveMode } from "@/lib/types/app";

interface ShareSearchHeaderProps {
  initialMode: ResolveMode;
  onLogoClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** Live results keep their search in the landing island. Direct links start empty. */
  search?: { value: string; onChange: (value: string) => void; onSubmit: (query: string, mode: ResolveMode) => void };
}

/** The result header keeps the landing controls, without the seasonal layers or autofocus. */
export function ShareSearchHeader({ initialMode, onLogoClick, search }: ShareSearchHeaderProps) {
  // Opening a shared link alone must not rewrite the visitor's preference.
  const [mode, setMode] = useState(initialMode);
  const switcher = useMemo(() => <ResolveModeSwitcher mode={mode} onChange={setMode} />, [mode]);
  const [draft, setDraft] = useState("");
  const [leaving, setLeaving] = useState(false);

  function submit(query: string) {
    setResolveMode(mode);
    if (search) {
      search.onSubmit(query, mode);
      return;
    }
    setLeaving(true);
    // Astro hands this to the landing island once, outside the URL and referrer.
    void navigate("/", { state: { shareSearch: query } }).finally(() => setLeaving(false));
  }

  return (
    <>
      <ShareLogoHeader onLogoClick={onLogoClick} />
      <div
        data-resolve-mode={mode}
        className="flex justify-center w-full px-[var(--mc-gap-rowitem)] mb-[var(--mc-gap-cards)]"
      >
        <HeroInput
          share
          leadingControl={switcher}
          value={search?.value ?? draft}
          onChange={search?.onChange ?? setDraft}
          onSubmit={submit}
          state={leaving ? InputState.Loading : InputState.Idle}
        />
      </div>
    </>
  );
}
