"use client";
// The phone's chrome (site revamp R1): a five-slot bar at the bottom (Home, Trade, this season's
// screen, Leagues, More) and the sheets it opens. 44px touch targets; the bottom safe-area inset
// lifts the bar clear of the iPhone home indicator.
import type { ReactNode } from "react";
import { SECTIONS, type SectionId } from "../../lib/siteNav";
import { useModalBehavior } from "../../lib/hooks/useModalBehavior";
import { CloseIcon, MoreIcon, SectionIcon } from "./icons";

export function PhoneBar({
  slots, activeSection, moreActive, disabled, onSection, onMore,
}: {
  slots: readonly SectionId[];
  activeSection: SectionId | null;
  moreActive: boolean;
  disabled: boolean;
  onSection: (id: SectionId) => void;
  onMore: () => void;
}) {
  const item = "flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-card px-1 pb-[max(env(safe-area-inset-bottom),0.5rem)] pl-[max(env(safe-area-inset-left),0.25rem)] pr-[max(env(safe-area-inset-right),0.25rem)] pt-1.5 sm:hidden"
    >
      {slots.map((id) => {
        const on = activeSection === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSection(id)}
            disabled={disabled && id !== "home"}
            aria-current={on ? "page" : undefined}
            className={`${item} ${on ? "font-semibold text-white" : "text-ink-3"}`}
          >
            <SectionIcon section={id} size={22} className={on ? "text-gold" : undefined} />
            {SECTIONS[id].label}
          </button>
        );
      })}
      <button type="button" onClick={onMore} className={`${item} ${moreActive ? "font-semibold text-white" : "text-ink-3"}`}>
        <MoreIcon size={22} className={moreActive ? "text-gold" : undefined} />
        More
      </button>
    </nav>
  );
}

/** A sheet that rises from the bottom of the phone (the More list, the league picker). */
export function PhoneSheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useModalBehavior(onClose);
  return (
    <div className="fixed inset-0 z-[90] bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="absolute inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-2xl border-t border-line bg-card pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pl-4 pr-1.5">
          <h2 className="text-[16px] font-semibold text-ink">{label}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-xl text-ink-2">
            <CloseIcon size={18} />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
