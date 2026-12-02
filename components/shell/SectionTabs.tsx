"use client";
// The tab row of a section that holds more than one screen (site revamp R1): Home (Dashboard,
// To-Do) and Players (Player data, Projections). One tab style: grey, white with a gold
// underline when open.
import type { MainTab } from "../../lib/hubs";
import { SCREEN_LABELS } from "../../lib/siteNav";

export default function SectionTabs({
  hubs, active, onSelect, label,
}: {
  hubs: readonly MainTab[];
  active: MainTab;
  onSelect: (hub: MainTab) => void;
  label: string;
}) {
  if (hubs.length < 2) return null;
  return (
    <div role="tablist" aria-label={label} className="flex h-11 items-stretch gap-0.5 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:px-6 lg:px-8">
      {hubs.map((hub) => {
        const on = hub === active;
        return (
          <button
            key={hub}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(hub)}
            className={`flex shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-[14px] font-medium transition-colors ${on ? "border-gold text-white" : "border-transparent text-ink-3 hover:text-white"}`}
          >
            {SCREEN_LABELS[hub] ?? hub}
          </button>
        );
      })}
    </div>
  );
}
