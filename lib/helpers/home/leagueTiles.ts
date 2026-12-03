// ============================================================
// Home's league tiles (site revamp R13, the R0 Home board): one tile per league the user is in.
// In season (H-2) they run best playoff odds first, and the big number is the playoff odds; a team
// that is out (under OUT_TILE_ODDS, or one its Direction reads as tanking) shows its chance at the
// 1.01 beside it in place of title odds. Out of season they run by Direction (Dynasty first, the
// League Overview's order), and the big number is the title odds for the season in play.
// ============================================================
import { DIRECTION_ORDER, directionShort, type TeamDirection } from "../direction/teamDirection";
import type { SitePhase } from "../../siteNav";
import type { SleeperRoster } from "../../types";

/** Under this playoff odds (%) a tile reads as out: the 1.01 is the number that matters there. */
export const OUT_TILE_ODDS = 20;

export interface TileData {
  leagueId: string;
  name: string;
  avatar: string | null;
  direction: TeamDirection | null;
  /** The user's playoff odds (0-100), null before the league's first sim. */
  playoffOdds: number | null;
  /** Title odds this season (0-100), null when unknown. */
  titleOdds: number | null;
  /** The user's chance at the next draft's 1.01 (0-100), null when unknown. */
  oneOhOne: number | null;
  record: { wins: number; losses: number; ties: number };
  /** Place in the standings (wins, then points for), and teams in the league. */
  rank: number | null;
  teams: number;
}

export interface TileFigures {
  big: string;
  bigLabel: string;
  side: string;
  sideLabel: string;
  /** "Contender · Push": the Direction chip. Empty before Direction is read. */
  chip: string;
  /** "8–4 · 3rd" */
  record: string;
}

const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

/** The user's place in the standings: wins, then points for (Sleeper's own order before tiebreaks). */
export function standingsRank(rosters: readonly SleeperRoster[], myRosterId: number): number | null {
  const pf = (r: SleeperRoster) => Number(r.settings?.fpts ?? 0) + Number(r.settings?.fpts_decimal ?? 0) / 100;
  const sorted = [...rosters].sort((a, b) =>
    Number(b.settings?.wins ?? 0) - Number(a.settings?.wins ?? 0)
    || Number(a.settings?.losses ?? 0) - Number(b.settings?.losses ?? 0)
    || pf(b) - pf(a));
  const at = sorted.findIndex((r) => Number(r.roster_id) === myRosterId);
  return at >= 0 ? at + 1 : null;
}

export const isOut = (t: Pick<TileData, "playoffOdds" | "direction">): boolean =>
  t.playoffOdds != null && (t.playoffOdds < OUT_TILE_ODDS || !!t.direction?.tank);

export function tileFigures(t: TileData, phase: SitePhase): TileFigures {
  const { wins, losses, ties } = t.record;
  const played = wins + losses + ties > 0;
  const record = `${wins}–${losses}${ties ? `–${ties}` : ""}${played && t.rank ? ` · ${ordinal(t.rank)}` : ""}`;
  const chip = t.direction ? `${t.direction.label} · ${directionShort(t.direction)}` : "";
  if (phase === "season") {
    const out = isOut(t);
    return {
      big: t.playoffOdds == null ? "—" : t.playoffOdds < 0.5 ? "Out" : pct(t.playoffOdds),
      bigLabel: t.playoffOdds == null ? "Playoffs · no sim yet" : "Playoffs",
      side: out ? pct(t.oneOhOne) : pct(t.titleOdds),
      sideLabel: out ? "Chance at the 1.01" : "Title",
      chip, record,
    };
  }
  const year = t.direction?.years[0];
  return {
    big: year ? pct(year.title) : "—",
    bigLabel: year ? `${year.season} title` : "Title odds",
    side: t.direction ? `${t.direction.marketRank} of ${t.direction.n}` : "—",
    sideLabel: "Market value rank",
    chip, record,
  };
}

/** In season: best playoff odds first (none yet last). Otherwise: Direction's order, then market value. Ties keep
 *  the order given (the user's Sleeper order). */
export function orderTiles<T extends TileData>(tiles: readonly T[], phase: SitePhase): T[] {
  if (phase === "season") {
    return [...tiles].sort((a, b) => {
      if (a.playoffOdds == null || b.playoffOdds == null) return Number(a.playoffOdds == null) - Number(b.playoffOdds == null);
      return b.playoffOdds - a.playoffOdds;
    });
  }
  const order = (t: TileData) => (t.direction ? DIRECTION_ORDER[t.direction.label] : 999);
  return [...tiles].sort((a, b) => order(a) - order(b) || (a.direction?.marketRank ?? 999) - (b.direction?.marketRank ?? 999));
}
