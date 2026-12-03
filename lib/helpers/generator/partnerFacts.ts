// ============================================================
// The other owner's spot, for an offer card (site revamp R9; the user on the
// Trade screen, T-15: "show on the Finder the other owner's current
// standing, playoff odds and title odds"). Pure.
// ============================================================

import type { TeamDirection } from "../direction/teamDirection";

export interface PartnerFacts {
  /** Place in the standings by record, then points for (null before a game is played). */
  rank: number | null;
  teams: number;
  /** "7–5" ("7–5–1" with a tie); null before a game is played. */
  record: string | null;
  /** Percent, from the league's newest Simulator run as Direction read it (null: none). */
  playoff: number | null;
  title: number | null;
  /** Direction's label for his team ("Contender", "Rebuilding"…). */
  label: string | null;
}

interface RosterLike {
  roster_id: number | string;
  settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number } | null;
}

const pointsFor = (r: RosterLike) => Number(r.settings?.fpts ?? 0) + Number(r.settings?.fpts_decimal ?? 0) / 100;
const winShare = (r: RosterLike) => {
  const w = Number(r.settings?.wins ?? 0), l = Number(r.settings?.losses ?? 0), t = Number(r.settings?.ties ?? 0);
  const games = w + l + t;
  return games > 0 ? (w + t / 2) / games : 0;
};

/** One roster's place and record. Ties in record are split by points for, as Sleeper's default standings do. */
export function standingOf(rosters: readonly RosterLike[], rosterId: number): { rank: number | null; record: string | null } {
  const me = rosters.find((r) => Number(r.roster_id) === rosterId);
  if (!me) return { rank: null, record: null };
  const played = rosters.some((r) => Number(r.settings?.wins ?? 0) + Number(r.settings?.losses ?? 0) + Number(r.settings?.ties ?? 0) > 0);
  if (!played) return { rank: null, record: null };
  const order = [...rosters].sort((a, b) => winShare(b) - winShare(a) || pointsFor(b) - pointsFor(a));
  const w = Number(me.settings?.wins ?? 0), l = Number(me.settings?.losses ?? 0), t = Number(me.settings?.ties ?? 0);
  return { rank: order.indexOf(me) + 1, record: `${w}–${l}${t > 0 ? `–${t}` : ""}` };
}

/** Everything the card's owner line shows. */
export function partnerFacts(rosters: readonly RosterLike[], rosterId: number, direction: TeamDirection | null | undefined): PartnerFacts {
  const { rank, record } = standingOf(rosters, rosterId);
  const year = direction?.years?.[0];
  return {
    rank, record, teams: rosters.length,
    playoff: direction?.playoffOdds != null ? Math.round(direction.playoffOdds) : null,
    title: year && year.titleSource === "sim" ? Math.round(year.title * 10) / 10 : null,
    label: direction?.label ?? null,
  };
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const pctText = (x: number) => (x >= 10 || x === 0 ? `${Math.round(x)}%` : `${x.toFixed(1).replace(/\.0$/, "")}%`);

/** "5th at 7–5 · playoffs 72% · title 8%" (each part only when known). */
export function partnerLine(f: PartnerFacts | null | undefined): string {
  if (!f) return "";
  return [
    f.rank != null && f.record ? `${ordinal(f.rank)} at ${f.record}` : null,
    f.playoff != null ? `playoffs ${pctText(f.playoff)}` : null,
    f.title != null ? `title ${pctText(f.title)}` : null,
  ].filter(Boolean).join(" · ");
}
