// ============================================================
// Offline: the rookie model's training table (stage 16 of the 2026-11-29
// prediction-model plan). One row per QB / RB / WR / TE who entered the NFL
// in a class: his draft pick (null = undrafted), the room he walked into
// (lib/projections/rookieModel.ts rookieTeamContext, the same function the
// cron runs live, on the season before and that September's week-1 rosters),
// and what he did in his first three seasons.
// Needs .model-data/nflverse/<season> for the class year − 1 on
// (fetch-nfl-history.ts) and draft_picks.json / combine.json
// (fetch-draft-history.ts).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { draftCapital, seasonLine, type SeasonLine } from "../../lib/projections/nextSeason";
import { seasonShares, type Align, type SeasonShare } from "../../lib/projections/offseason";
import { pffRoleIndex, pffPlayerKey } from "../../lib/projections/pffRoles";
import { chartTiers, modelPosition, playedGame, type ModelPosition } from "../../lib/projections/playerLayer";
import type { DraftPick } from "../../lib/projections/rookieDraft";
import { rookieTeamContext, type RookieRoom } from "../../lib/projections/rookieModel";
import type { CombineRow } from "./fetch-draft-history";
import { loadDepthCharts, loadPffRoleRows, loadPlayerGames, loadPlayerIds, loadRosterStatus, NFLVERSE_DIR, pffIdIndex } from "./history";

export interface RookieRow {
  S: number;
  gsis: string;
  name: string | null;
  pos: ModelPosition;
  /** Overall pick; null = undrafted. */
  pick: number | null;
  round: number | null;
  /** The team that drafted him (undrafted: his week-1 team, else his first game's). */
  team: string | null;
  /** Age on September 1 of his rookie season (null = no birth date). */
  age: number | null;
  /** Same-position rookies his team drafted ahead of him in the class. */
  ahead: number;
  /** The draft capital his team spent on his position's other rookies in the class, ahead of him or behind (D1 of
   *  the offseason depth chart plan; a test input). */
  rivals: number;
  /** His place on his team's Week-1 depth chart: 1 top, 2 backup, 3 deep, null = not listed (a test input). */
  chart: 1 | 2 | 3 | null;
  room: RookieRoom | null;
  /** The same room with the departures weighted by where HE lined up as a rookie (PFF, 2018+; null without it): what
   *  a perfect read of his role would say. A test, never a live input. */
  roomAsPlayed: RookieRoom | null;
  /** Where he lined up as a rookie (null without PFF). */
  align: Align | null;
  /** Seasons 1–3 (null = no game played; undefined = the season hasn't been played or isn't on disk). */
  y: (SeasonLine | null | undefined)[];
  /** His team in each of those seasons' last game. */
  wt: number | null;
  forty: number | null;
}

const readJson = <T>(name: string): T => {
  const file = path.join(NFLVERSE_DIR, name);
  if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fetch-draft-history.ts`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
};

export const loadDraftPicks = () => readJson<DraftPick[]>("draft_picks.json");
export const loadCombine = () => readJson<CombineRow[]>("combine.json");

const hasSeason = (s: number) => fs.existsSync(path.join(NFLVERSE_DIR, String(s), "player_games.json"));

/** Rookie classes `first`…`last` (each needs the season before it on disk). */
export function loadRookieRows(first: number, last: number): RookieRow[] {
  const picks = loadDraftPicks();
  const combine = new Map(loadCombine().filter((c) => c.pfr_id).map((c) => [c.pfr_id!, c]));
  const seasons: number[] = [];
  for (let s = first - 1; s <= last + 2; s++) if (hasSeason(s)) seasons.push(s);
  const byPff = pffIdIndex(seasons);
  const pff = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const games = new Map<number, Map<string, PlayerGameRow[]>>();
  const allRows = new Map<number, PlayerGameRow[]>();
  for (const s of seasons) {
    const rows = loadPlayerGames(s);
    allRows.set(s, rows);
    const by = new Map<string, PlayerGameRow[]>();
    for (const g of rows) if (modelPosition(g.position)) (by.get(g.gsis_id) ?? by.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
    games.set(s, by);
  }
  const lineOf = (s: number, gsis: string): SeasonLine | null | undefined => (games.has(s) ? seasonLine(games.get(s)!.get(gsis) ?? []) : undefined);

  const out: RookieRow[] = [];
  for (let S = first; S <= last; S++) {
    if (!hasSeason(S) || !hasSeason(S - 1)) throw new Error(`season ${S} or ${S - 1} missing: run npx jiti scripts/model/fetch-nfl-history.ts ${S - 1} ${S}`);
    const ids = loadPlayerIds(S);
    const idOf = new Map(ids.map((i) => [i.gsis_id, i]));
    // Each veteran's team going into S: his week-1 roster status, as the next-season fit reads it.
    const week1 = new Map<string, string | null>();
    for (const r of loadRosterStatus(S)) {
      if (r.week !== 1) continue;
      week1.set(r.gsis_id, r.status === "ACT" || r.status === "INA" || r.status === "RES" || r.status === "SUS" ? r.team : null);
    }
    const firstTeam = (gsis: string): string | null => [...(games.get(S)!.get(gsis) ?? [])].sort((a, b) => a.week - b.week)[0]?.team ?? null;
    const prior: Map<string, SeasonShare> = seasonShares(allRows.get(S - 1)!, S - 1, pff, modelPosition);
    const teamNext = (p: SeasonShare) => (week1.has(p.gsis) ? week1.get(p.gsis)! : firstTeam(p.gsis));
    const priorPts = new Map<string, number>();
    for (const [gsis, list] of games.get(S - 1)!) { const l = seasonLine(list); if (l) priorPts.set(gsis, l.games); }
    const week1Chart = new Map(loadDepthCharts(S).filter((c) => c.week === 1).map((c) => [c.team, chartTiers(c.chart)]));
    const ctx = rookieTeamContext({ rows: allRows.get(S - 1)!, season: S - 1, shares: prior, teamNext, modelPosition });

    const classPicks = picks.filter((p) => p.season === S && p.gsis_id);
    const drafted = new Set(classPicks.map((p) => p.gsis_id!));
    type Entrant = { gsis: string; name: string | null; pos: ModelPosition; pick: number | null; round: number | null; team: string | null; pfr: string | null; draftAge: number | null };
    const entrants: Entrant[] = classPicks.map((p) => ({ gsis: p.gsis_id!, name: p.name, pos: p.pos, pick: p.pick, round: p.round, team: p.team, pfr: p.pfr_id, draftAge: p.age }));
    for (const i of ids) {
      const pos = modelPosition(i.position);
      if (!pos || i.rookie_year !== S || i.draft_number != null || drafted.has(i.gsis_id)) continue;
      entrants.push({ gsis: i.gsis_id, name: i.name, pos, pick: null, round: null, team: week1.get(i.gsis_id) ?? firstTeam(i.gsis_id) ?? i.team ?? null, pfr: i.pfr_id, draftAge: null });
    }
    for (const e of entrants) {
      const birth = idOf.get(e.gsis)?.birth_date;
      const age = birth ? (Date.parse(`${S}-09-01`) - Date.parse(birth)) / (365.25 * 86400_000) : e.draftAge != null ? e.draftAge + 0.35 : null;
      // Where he lined up as a rookie (PFF): the "perfect role read" test.
      let wide = 0, slot = 0, inline = 0;
      for (const g of games.get(S)!.get(e.gsis) ?? []) {
        if (!playedGame(g)) continue;
        const r = pff.players.get(pffPlayerKey(S, g.week, e.gsis));
        if (r) { wide += r.wide; slot += r.slot; inline += r.inline; }
      }
      const snaps = wide + slot + inline;
      const align: Align | null = (e.pos === "WR" || e.pos === "TE") && snaps >= 40 ? [wide / snaps, slot / snaps, inline / snaps, 0] : null;
      const c = e.pfr ? combine.get(e.pfr) : undefined;
      out.push({
        S, gsis: e.gsis, name: e.name, pos: e.pos, pick: e.pick, round: e.round, team: e.team, age,
        ahead: e.pick == null ? 0 : classPicks.filter((p) => p.team === e.team && p.pos === e.pos && p.pick < e.pick!).length,
        rivals: e.team == null ? 0 : classPicks.filter((p) => p.team === e.team && p.pos === e.pos && p.gsis_id !== e.gsis).reduce((sum, p) => sum + draftCapital(p.pick), 0),
        chart: (() => { const at = e.team ? week1Chart.get(e.team)?.get(e.gsis) : undefined; return at && at.pos === e.pos && at.tier > 0 ? (at.tier as 1 | 2 | 3) : null; })(),
        room: e.team ? ctx.room(e.team, e.pos) : null,
        roomAsPlayed: e.team && align ? ctx.room(e.team, e.pos, align) : null,
        align,
        y: [lineOf(S, e.gsis), lineOf(S + 1, e.gsis), lineOf(S + 2, e.gsis)],
        wt: c?.wt ?? null, forty: c?.forty ?? null,
      });
    }
  }
  return out;
}
