// ============================================================
// NFL draft picks as the rookie model reads them (stage 16 of the 2026-11-29
// prediction-model plan). Pure: nflverse's draft_picks file (every pick since
// 1980, gsis ids from the class's first roster on) for the offline fit, and
// the same row built from the app's own draft cache (cfd_draft_picks) for the
// class that was just drafted.
// ============================================================

import { normalizeTeam } from "../helpers/teamCode";
import { cellInt, cellNum, cellStr, columnOrNull, type NflverseTable } from "../nflverse/table";
import { modelPosition, type ModelPosition } from "./playerLayer";

export interface DraftPick {
  season: number;
  round: number;
  /** Overall pick. */
  pick: number;
  /** The drafting team, Sleeper's spelling. */
  team: string | null;
  gsis_id: string | null;
  pfr_id: string | null;
  name: string | null;
  pos: ModelPosition;
  college: string | null;
  /** Age in whole years at the draft (Pro Football Reference's). */
  age: number | null;
}

/** Pro Football Reference's team codes → Sleeper's (the ones normalizeTeam doesn't already know). */
const PFR_TEAMS: Readonly<Record<string, string>> = {
  GNB: "GB", KAN: "KC", NOR: "NO", NWE: "NE", SFO: "SF", TAM: "TB", LVR: "LV", SDG: "LAC", RAI: "LV", RAM: "LAR", PHO: "ARI",
};

export const draftTeam = (team: string | null | undefined): string | null => {
  const t = team?.trim().toUpperCase();
  return t ? PFR_TEAMS[t] ?? normalizeTeam(t) : null;
};

/** Every QB / RB / FB / WR / TE pick in nflverse's draft_picks table. */
export function draftPicksFromTable(t: NflverseTable): DraftPick[] {
  const c = Object.fromEntries(
    ["season", "round", "pick", "team", "gsis_id", "pfr_player_id", "pfr_player_name", "position", "college", "age"].map((k) => [k, columnOrNull(t, k)])
  );
  const out: DraftPick[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const season = cellInt(c.season(i)), round = cellInt(c.round(i)), pick = cellInt(c.pick(i));
    const pos = modelPosition(cellStr(c.position(i)));
    if (season == null || round == null || pick == null || !pos) continue;
    out.push({
      season, round, pick, team: draftTeam(cellStr(c.team(i))), gsis_id: cellStr(c.gsis_id(i)), pfr_id: cellStr(c.pfr_player_id(i)),
      name: cellStr(c.pfr_player_name(i)), pos, college: cellStr(c.college(i)), age: cellNum(c.age(i)),
    });
  }
  return out;
}
