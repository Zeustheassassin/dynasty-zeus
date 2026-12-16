// Line icons for the shell (site revamp R1), drawn to the R0 mock-ups. Decorative: each sits
// beside a word or inside a labelled button, so they are aria-hidden.
import type { SectionId } from "../../lib/siteNav";

type IconProps = { size?: number; className?: string };

function Stroke({ size = 20, className, d, width = 1.8 }: IconProps & { d: string; width?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  );
}

export function BoltIcon({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.5z" />
    </svg>
  );
}

/** The playoff mark in the league sidebar (12/16): still alive, or champion. */
export function TrophyIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M7 3h10v2h3.5v2.5A4.5 4.5 0 0 1 16.6 12 5.5 5.5 0 0 1 13 14.8V17h3v4H8v-4h3v-2.2A5.5 5.5 0 0 1 7.4 12 4.5 4.5 0 0 1 3.5 7.5V5H7zm0 4H5.5v.5A2.5 2.5 0 0 0 7.1 9.8 6 6 0 0 1 7 8.5zm10 0v1.5a6 6 0 0 1-.1 1.3 2.5 2.5 0 0 0 1.6-2.3V7z" />
    </svg>
  );
}

export function CrownIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M3 7.5l4.8 3.8L12 4l4.2 7.3L21 7.5 19 19H5z" />
    </svg>
  );
}

export const BellIcon = (p: IconProps) => <Stroke {...p} d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" />;
export const SearchIcon = (p: IconProps) => <Stroke {...p} width={2} d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5" />;
export const ChevronDownIcon = (p: IconProps) => <Stroke {...p} width={2} d="M6 9l6 6 6-6" />;
export const MoreIcon = (p: IconProps) => <Stroke {...p} width={3} d="M5 12h.01M12 12h.01M19 12h.01" />;
export const CloseIcon = (p: IconProps) => <Stroke {...p} width={2} d="M6 6l12 12M18 6L6 18" />;

const SECTION_PATHS: Record<SectionId, string> = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  leagues: "M5 6h14M5 12h14M5 18h14",
  trade: "M7 7h12l-3-3M17 17H5l3 3",
  gameday: "M5 19c-1-6 2-12 14-14 1 6-2 12-14 14zM9 15l6-6",
  players: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-6 8-6s6.5 2 8 6",
  draft: "M8 4h8v3H8zM6 5.5H5V20h14V5.5h-1M9 12h6M9 16h6",
  scouting: "M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  management: "M4 7h16v12H4zM4 11h16M8 15h3",
};

export function SectionIcon({ section, ...p }: IconProps & { section: SectionId }) {
  return <Stroke {...p} d={SECTION_PATHS[section]} />;
}

/** The refresh arrow (R0 rules board, the one refresh spot). */
export function RefreshIcon({ size = 16, className }: IconProps) {
  return <Stroke size={size} className={className} width={2} d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />;
}

/** The gear: Settings & Upkeep (site revamp R17). */
export function GearIcon({ size = 19, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}
