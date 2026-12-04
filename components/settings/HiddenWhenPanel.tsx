"use client";
// Settings & Upkeep → What's hidden when (site revamp R17; the user's V-16): every rule that shows or hides part of the
// app by the time of year or a team's state, and where each stands right now (lib/settings/hiddenWhen.ts).
import { useMemo } from "react";
import { Card } from "../ui/Card";
import type { SleeperNFLState } from "../../lib/types";
import { getSitePhase } from "../../lib/siteNav";
import { isDraftBoardDormant } from "../../lib/helpers/season";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { HIDDEN_WHEN, type HiddenWhenContext, type NowState } from "../../lib/settings/hiddenWhen";

const NOW_CHIP: Record<NowState, { text: string; cls: string }> = {
  shown: { text: "Showing now", cls: "border-good/40 text-good" },
  hidden: { text: "Hidden now", cls: "border-line-strong text-ink-3" },
  follows: { text: "By league", cls: "border-line text-ink-3" },
};

export default function HiddenWhenPanel({ nflState }: { nflState: SleeperNFLState | null }) {
  const { live, clock } = useDraftNightState();
  const ctx = useMemo((): HiddenWhenContext => ({
    phase: getSitePhase(nflState, live),
    draftDormant: isDraftBoardDormant(nflState),
    onClock: clock.length > 0,
    month: new Date().getMonth() + 1,
  }), [nflState, live, clock.length]);
  const areas = useMemo(() => [...new Set(HIDDEN_WHEN.map((r) => r.area))], []);

  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-relaxed text-ink-3">
        What the app shows or hides by the time of year or by your team&apos;s state. Nothing is hidden for good: a screen under More still opens, and a
        hidden tab comes back when its time does.
      </p>
      {areas.map((area) => (
        <Card key={area} padding="lg">
          <h2 className="font-display text-[20px] font-bold uppercase tracking-[0.03em] text-ink">{area}</h2>
          <ul className="mt-2 divide-y divide-line">
            {HIDDEN_WHEN.filter((r) => r.area === area).map((r) => {
              const state = r.now(ctx);
              const chip = NOW_CHIP[state];
              const note = r.nowNote?.(ctx) ?? null;
              return (
                <li key={r.id} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold text-ink">{r.what}</div>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{r.rule}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-start gap-1 sm:w-44 sm:items-end">
                    {state === "follows" && note
                      ? <span className="text-[12px] text-ink-2">{note}</span>
                      : <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${chip.cls}`}>{chip.text}</span>}
                    {state !== "follows" && note && <span className="text-[12px] text-ink-3">{note}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}
