"use client";
// A pick list that reads as a small pill (2026-12-06): the stance on a player and an owner's hold on him, on a
// roster row, a Finder card, the Player card and My Players. The pill is as wide as what it says now, not as its
// longest choice (a plain <select> is, which pushed it under every roster row); the real <select> lies over it,
// invisible, so the keyboard, a screen reader and a phone's own picker work as before.
import type { ReactNode } from "react";

/** The pill's colours: quiet with nothing set, bright once set; good and bad only where the choice is one. */
export const PILL_TONE = {
  empty: "border-line-strong text-ink-3 hover:border-ink-3 hover:text-ink-2",
  set: "border-line-strong bg-raised text-ink hover:border-ink-3",
  good: "border-good/40 bg-good/[.13] text-good",
  bad: "border-bad/40 bg-bad/[.13] text-bad",
} as const;

export function PickerPill({ value, onChange, text, tone, label, title, children }: {
  value: string;
  onChange: (value: string) => void;
  /** What the pill says: the choice in force, or what it sets when there is none. */
  text: string;
  tone: keyof typeof PILL_TONE;
  /** The pick list's name for a screen reader. */
  label: string;
  title?: string;
  /** The <option>s. */
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={`relative inline-flex h-8 min-w-0 max-w-full shrink-0 items-center gap-1 rounded-full border pl-2.5 pr-1.5 text-[12px] font-medium transition focus-within:ring-2 focus-within:ring-gold sm:h-6 ${PILL_TONE[tone]}`}
    >
      <span className="truncate">{text}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 opacity-70">
        <path d="M6 9l6 6 6-6" />
      </svg>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-full bg-card text-[13px] text-ink opacity-0"
      >
        {children}
      </select>
    </span>
  );
}
