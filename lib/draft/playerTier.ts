/**
 * Draft-outcome tiers — the six-way scale the Draft History boards grade a
 * drafted player on, replacing the old hit / neutral / bust split.
 *
 * The scale answers "what did this pick actually turn into on a dynasty
 * roster", from best to worst:
 *
 *   star     — a positional difference-maker you build around
 *   starter  — an every-week starter, not a centrepiece
 *   flex     — startable in a flex spot / matchup-dependent
 *   bench    — real bench depth, worth a roster spot
 *   clogger  — occupies a roster spot without earning it
 *   cut      — gone; the pick returned nothing
 *
 * Order is meaningful: PLAYER_TIERS is best→worst and every consumer (grade
 * buttons, stacked bars, summary rows) iterates it rather than hand-listing
 * tiers, so adding or reordering a tier is a one-line change here.
 *
 * Stored per user in `consensus_player_grades.tier_grades` (migration 055) as
 * one jsonb blob keyed `"{year}_{player_id}"`.
 */

export const PLAYER_TIERS = ["star", "starter", "flex", "bench", "clogger", "cut"] as const;

export type PlayerTier = (typeof PLAYER_TIERS)[number];

export interface TierMeta {
  /** Full name, used in tooltips, legends and summary rows. */
  label: string;
  /** One character for the compact grade buttons on a dense board row. */
  glyph: string;
  /** Text colour for the tier's own label / value. */
  text: string;
  /** Solid fill for a segment of the per-slot stacked bar. */
  bar: string;
  /** Border+fill+text for the grade button when this tier is the active one. */
  activeBtn: string;
  /** Row tint on the Consensus Board once a player carries this tier. */
  rowBg: string;
}

/**
 * The site's colour rules (site revamp R0; recoloured in R14a, the user: the old colouring was "hard on the eyes"):
 * green is good, red is bad, everything between is neutral, and gold stays the user's own colour. A Star is solid
 * green and a Starter a green tint; Flex and Bench Depth are neutral (bright and dim); a Roster Clogger is a red
 * tint and a Cut solid red. The per-slot bar reads as one run from green through grey to red.
 */
export const TIER_META: Record<PlayerTier, TierMeta> = {
  star: {
    label: "Star", glyph: "★",
    text: "text-good", bar: "bg-good",
    activeBtn: "border-good bg-good text-ground",
    rowBg: "bg-good/[.08]",
  },
  starter: {
    label: "Starter", glyph: "S",
    text: "text-good/75", bar: "bg-good/45",
    activeBtn: "border-good/50 bg-good/[.13] text-good",
    rowBg: "bg-good/[.04]",
  },
  flex: {
    label: "Flex", glyph: "F",
    text: "text-ink-2", bar: "bg-ink-3",
    activeBtn: "border-line-strong bg-selected text-ink",
    rowBg: "bg-raised/60",
  },
  bench: {
    label: "Bench Depth", glyph: "B",
    text: "text-ink-3", bar: "bg-line-strong",
    activeBtn: "border-line-strong bg-raised text-ink-2",
    rowBg: "bg-raised/30",
  },
  clogger: {
    label: "Roster Clogger", glyph: "R",
    text: "text-bad/75", bar: "bg-bad/45",
    activeBtn: "border-bad/50 bg-bad/[.13] text-bad",
    rowBg: "bg-bad/[.04]",
  },
  cut: {
    label: "Cut", glyph: "X",
    text: "text-bad", bar: "bg-bad",
    activeBtn: "border-bad bg-bad text-ground",
    rowBg: "bg-bad/[.08]",
  },
};

/**
 * Narrow an unknown (a jsonb value from Supabase, or a localStorage blob) to a
 * tier. Both stores are plain untyped JSON, and one of them now holds a RETIRED
 * scale — so a stray "hit"/"neutral"/"bust" must be rejected rather than cast.
 */
export function isPlayerTier(value: unknown): value is PlayerTier {
  return typeof value === "string" && (PLAYER_TIERS as readonly string[]).includes(value);
}

/** Drop anything that isn't a known tier from a raw stored blob. */
export function sanitizeTierMap(raw: unknown): Record<string, PlayerTier> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, PlayerTier> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isPlayerTier(value)) out[key] = value;
  }
  return out;
}

// ── Pick-slot report ────────────────────────────────────────────────────────

export type TierCounts = Record<PlayerTier, number>;

export const emptyTierCounts = (): TierCounts =>
  Object.fromEntries(PLAYER_TIERS.map((t) => [t, 0])) as TierCounts;

export interface TierReportPlayer {
  name: string;
  position: string;
  year: string;
  tier: PlayerTier;
  avgPickNo: number;
}

export interface TierReportRow {
  /** "1.05" — the pick slot this player's average draft position lands in. */
  slot: string;
  counts: TierCounts;
  /** Share of the slot in each tier, 0–1. Zero for every tier when total is 0. */
  rates: TierCounts;
  total: number;
  players: TierReportPlayer[];
}

/** One graded player, already resolved to a pick slot by the caller. */
export interface TierReportInput extends TierReportPlayer {
  slot: string;
}

/**
 * Group graded players by pick slot and count each slot's tier distribution.
 *
 * Kept free of any slot *derivation* — the caller resolves `slot` — so this
 * stays a pure grouping function with no dependency on the DraftHub's
 * `toPickSlot`, which lives in a component module.
 */
export function buildTierReport(rows: TierReportInput[]): TierReportRow[] {
  const bySlot = new Map<string, { counts: TierCounts; players: TierReportPlayer[] }>();

  for (const row of rows) {
    let entry = bySlot.get(row.slot);
    if (!entry) {
      entry = { counts: emptyTierCounts(), players: [] };
      bySlot.set(row.slot, entry);
    }
    entry.counts[row.tier]++;
    entry.players.push({
      name: row.name, position: row.position, year: row.year,
      tier: row.tier, avgPickNo: row.avgPickNo,
    });
  }

  return Array.from(bySlot.entries())
    .map(([slot, { counts, players }]) => {
      const total = PLAYER_TIERS.reduce((sum, t) => sum + counts[t], 0);
      const rates = Object.fromEntries(
        PLAYER_TIERS.map((t) => [t, total ? counts[t] / total : 0]),
      ) as TierCounts;
      return {
        slot,
        counts,
        rates,
        total,
        players: [...players].sort((a, b) => a.avgPickNo - b.avgPickNo),
      };
    })
    .sort((a, b) => compareSlots(a.slot, b.slot));
}

/** "1.12" sorts before "2.01" — compare round first, then slot, numerically. */
export function compareSlots(a: string, b: string): number {
  const [ar, as_] = a.split(".").map(Number);
  const [br, bs_] = b.split(".").map(Number);
  return (ar - br) || (as_ - bs_);
}

// ── Summary buckets ─────────────────────────────────────────────────────────

export interface SlotGroup {
  label: string;
  round: number;
  min: number;
  max: number;
}

/** The buckets the summary table's columns are rolled up into. */
export const SLOT_GROUPS: readonly SlotGroup[] = [
  { label: "Early 1st", round: 1, min: 1, max: 4 },
  { label: "Mid 1st",   round: 1, min: 5, max: 8 },
  { label: "Late 1st",  round: 1, min: 9, max: 12 },
  { label: "Early 2nd", round: 2, min: 1, max: 4 },
  { label: "Mid 2nd",   round: 2, min: 5, max: 8 },
  { label: "Late 2nd",  round: 2, min: 9, max: 12 },
  { label: "Early 3rd", round: 3, min: 1, max: 4 },
  { label: "Mid 3rd",   round: 3, min: 5, max: 8 },
  { label: "Late 3rd",  round: 3, min: 9, max: 12 },
  { label: "4th Round", round: 4, min: 1, max: 12 },
  { label: "5th+/Waiv", round: 5, min: 1, max: 999 },
];

export interface TierSummaryGroup extends SlotGroup {
  counts: TierCounts;
  total: number;
}

/**
 * Roll a per-slot report up into the SLOT_GROUPS buckets, dropping any bucket
 * nothing has been graded into yet so the summary never renders empty columns.
 *
 * The 5th+ bucket deliberately swallows every round past the 4th, including
 * waiver adds that resolve to a very late slot — the old summary matched it as
 * `round === 5` only, which silently dropped a 6th-round grade out of the
 * totals entirely.
 */
export function summarizeTiersByGroup(report: TierReportRow[]): TierSummaryGroup[] {
  return SLOT_GROUPS.map((group) => {
    const counts = emptyTierCounts();
    let total = 0;
    for (const row of report) {
      const [round, slot] = row.slot.split(".").map(Number);
      const inGroup = group.round === 5
        ? round >= 5
        : round === group.round && slot >= group.min && slot <= group.max;
      if (!inGroup) continue;
      for (const t of PLAYER_TIERS) counts[t] += row.counts[t];
      total += row.total;
    }
    return { ...group, counts, total };
  }).filter((g) => g.total > 0);
}
