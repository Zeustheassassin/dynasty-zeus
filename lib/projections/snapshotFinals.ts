// ============================================================
// Each player's final projection from the saved snapshots (stage 3 of
// the 2026-11-29 prediction-model plan; the saves are stage 1's
// projection_snapshots / projection_snapshot_rows).
// ============================================================
// For one season-week and one source, a player's final is his row in the
// last save of that source taken before HIS kickoff (routine Tue / Wed /
// Fri / Sun saves and the pre-kickoff ones). Missing from that save = the
// source dropped him (ruled out: no projection). A week with no save of the
// source before his kickoff (the weeks before stage 1 went live, or a game
// that kicked off before the first save) falls back to the source's
// after-the-week backfill (label backfill:<source>); Sleeper's past weeks
// are RotoWire's final pre-game numbers (ruled-out players at 0, checked on
// 2023 week 7), ESPN's and FantasyPros' their final for the week.
// ============================================================

export type SnapshotKind = "routine" | "pre_kickoff" | "backfill";

export interface SnapshotMeta {
  id: string;
  kind: SnapshotKind;
  label: string;
  taken_at: string;
  /** Rows saved per source in this save ({} or a 0 = the source wasn't saved). */
  sources: Record<string, number>;
}

export interface SnapshotRow {
  snapshot_id: string;
  source: string;
  sleeper_id: string | null;
  name: string;
  position: string;
  team: string | null;
  fpts: number | null;
  stats: Record<string, number>;
  /** Model rows only (stage 11, weekFinals.ts): the saved range (DEFAULT_SCORING, given he plays), and which of the
   *  user's calls a "model + your calls" line applied (playerCalls.ts callKinds). Carried through to the finals. */
  range?: SavedRange | null;
  kinds?: string;
}

/** projection_model_rows.range (gameSim.ts PlayerRange, migration 117). */
export interface SavedRange {
  mean: number;
  p20: number;
  p50: number;
  p80: number;
  spikeLine: number;
  spike: number;
  dudLine: number | null;
  dud: number | null;
}

export interface FinalProjection {
  row: SnapshotRow;
  /** "live" = a save before his kickoff; "backfill" = the after-the-week fetch. */
  from: "live" | "backfill";
  takenAt: string;
}

export interface FinalsResult {
  /** source → Sleeper id → final (players the source dropped before kickoff are absent). */
  bySource: Map<string, Map<string, FinalProjection>>;
  /** source → how many finals came from a live save vs the backfill, and how many were dropped. */
  counts: Record<string, { live: number; backfill: number; dropped: number }>;
}

/**
 * Finals for one season-week. `kickoffFor(team)` gives a team's kickoff (ms) that week, or null
 * (unknown team / bye: the backfill is used, else the last save).
 */
export function finalProjections(
  snapshots: readonly SnapshotMeta[],
  rows: readonly SnapshotRow[],
  kickoffFor: (team: string | null) => number | null
): FinalsResult {
  const metaById = new Map(snapshots.map((s) => [s.id, s]));
  // source → snapshot id → sleeper id → row
  const saved = new Map<string, Map<string, Map<string, SnapshotRow>>>();
  for (const r of rows) {
    if (!r.sleeper_id || !metaById.has(r.snapshot_id)) continue;
    let bySnap = saved.get(r.source);
    if (!bySnap) saved.set(r.source, (bySnap = new Map()));
    let byPlayer = bySnap.get(r.snapshot_id);
    if (!byPlayer) bySnap.set(r.snapshot_id, (byPlayer = new Map()));
    byPlayer.set(r.sleeper_id, r);
  }

  const bySource = new Map<string, Map<string, FinalProjection>>();
  const counts: FinalsResult["counts"] = {};
  for (const [source, bySnap] of saved) {
    const has = (s: SnapshotMeta) => (s.sources?.[source] ?? 0) > 0 || bySnap.has(s.id);
    const live = snapshots
      .filter((s) => s.kind !== "backfill" && has(s))
      .map((s) => ({ s, at: Date.parse(s.taken_at) }))
      .sort((a, b) => a.at - b.at);
    const backfill = snapshots.find((s) => s.kind === "backfill" && s.label === `backfill:${source}` && has(s));

    // Everyone the source listed in any save, with the team it last gave him.
    const teamOf = new Map<string, string | null>();
    for (const { s } of live) for (const [id, r] of bySnap.get(s.id) ?? []) teamOf.set(id, r.team);
    if (backfill) for (const [id, r] of bySnap.get(backfill.id) ?? []) if (!teamOf.has(id) || teamOf.get(id) == null) teamOf.set(id, r.team);

    const finals = new Map<string, FinalProjection>();
    const c = { live: 0, backfill: 0, dropped: 0 };
    for (const [id, team] of teamOf) {
      const kickoff = kickoffFor(team);
      const before = kickoff == null ? undefined : [...live].reverse().find(({ at }) => at < kickoff);
      if (before) {
        const row = bySnap.get(before.s.id)?.get(id);
        if (row) {
          finals.set(id, { row, from: "live", takenAt: before.s.taken_at });
          c.live++;
        } else c.dropped++;
        continue;
      }
      const pick = backfill ?? (kickoff == null ? live[live.length - 1]?.s : undefined);
      if (!pick) continue;
      const row = bySnap.get(pick.id)?.get(id);
      if (row) {
        finals.set(id, { row, from: pick.kind === "backfill" ? "backfill" : "live", takenAt: pick.taken_at });
        if (pick.kind === "backfill") c.backfill++;
        else c.live++;
      } else c.dropped++;
    }
    bySource.set(source, finals);
    counts[source] = c;
  }
  return { bySource, counts };
}
