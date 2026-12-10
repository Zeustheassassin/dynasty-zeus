// ============================================================
// What a startup took, and kicker picks (startup draft plan S2, 2026-12-10). Pure.
// ============================================================
// The user, 12/09: in a startup before the NFL draft a kicker stands for a
// rookie pick, "Kicker number 1 is 1.01, Kicker number 2 is 1.02, Kicker
// number 14 is 2.02 ... whatever kicker is taken so there is no posted named
// list. Just the first one drafted". And: "if rookies are picked during the
// startup and not just pick slots THEN there will only be a singular draft for
// that league that year". So each startup is one of three:
//
//   kickers   kickers taken in a league with no K lineup slot: a rookie draft
//             follows, and the Nth kicker taken is its pick N (1.01, 1.02 ...
//             in the order the picks are made, whatever the draft's snake).
//             Kickers past teams x the league's rookie rounds stand for nothing.
//   rookies   rookies of the season's class taken: the startup is the season's
//             only draft and that season's rookie picks are spent.
//   ownPicks  neither (my call, to confirm with the user): a rookie draft
//             follows with each team's own picks.
//
// Measured 12/10 on the user's 34 startups since 2024 (Sleeper, read-only):
//   - 15 took kickers: every one started before the NFL draft, in a league
//     with no K slot, took teams x the league's draft_rounds kickers (48, or
//     36 for three rounds) plus 0 to 3 more at the very end, and was followed
//     by a rookie draft. The first kicker went by pick 28.
//   - 18 took rookies: every one started after the NFL draft, took no kicker
//     and was the season's only draft. The first rookie went by pick 19.
//   - None took neither.
//   - On three of them (Dyenasty 2.0, The Colosseum, Pass the Pigskin) the
//     team that took kicker N held rookie pick N when the commissioner turned
//     the kickers into Sleeper picks: 144 of 144, once the 67 pick moves of
//     the trades made after that were rolled back.
// A pick counts as a rookie of the class only once the NFL draft has started
// (nflDraftStart): before it, Sleeper's years_exp 0 is last year's class (Ashton
// Jeanty at pick 13 of The Colosseum, January 2026; 4 and 5 more in two others).
//
// Before a pick says which (no kicker, no rookie, under NEITHER_AFTER_ROUNDS
// rounds made), the startup's timing does: before the NFL draft in a league
// with no K slot, kickers; after it, rookies (34 of 34 on the account). The
// user can set any startup to any of the three (AppSettings.startupCalls).
// ============================================================

import type { SleeperDraftPick, SleeperLeague } from "../types";
import { nflDraftStart } from "./draftClass";
import { slotLabel, type ListedDraft } from "./myDrafts";

export type StartupClass = "kickers" | "rookies" | "ownPicks";

export const STARTUP_CLASSES: readonly StartupClass[] = ["kickers", "rookies", "ownPicks"];

export const isStartupClass = (x: unknown): x is StartupClass =>
  typeof x === "string" && (STARTUP_CLASSES as readonly string[]).includes(x);

/** Why the startup reads as it does: a kicker taken, a rookie of the class taken, NEITHER_AFTER_ROUNDS rounds with
 *  neither, or (before any of those) the startup's timing against the NFL draft. */
export type StartupBasis = "kickers" | "rookies" | "neither" | "timing";

/** Rounds made with no kicker and no rookie before the startup reads as one that took neither. The latest first
 *  kicker on the account was pick 28 (round 3), the latest first rookie pick 19. */
export const NEITHER_AFTER_ROUNDS = 5;

/** A league that doesn't say how many rounds its rookie draft has: four, as 29 of the account's 34 startups' leagues. */
export const DEFAULT_ROOKIE_ROUNDS = 4;

const SKILL = new Set(["QB", "RB", "WR", "TE"]);

export interface KickerPick {
  /** 1 = the first kicker taken. */
  n: number;
  /** The rookie pick he stands for, "1.01"; null past the rookie draft's last pick. */
  slot: string | null;
  round: number | null;
  inRound: number | null;
  playerId: string;
  name: string;
  /** Where he went in the startup: its pick number and "round.place". */
  startupPickNo: number;
  startupSlot: string;
  /** The roster that took him. */
  takenBy: number;
}

export interface StartupRead {
  /** What the picks (or before them the timing) say. */
  auto: StartupClass;
  basis: StartupBasis;
  /** What counts: the user's call when they made one, else `auto`. */
  kind: StartupClass;
  /** The user's call for this startup (null: none). */
  call: StartupClass | null;
  /** The league's lineup has a K slot (its kickers are kickers, never picks). */
  kSlot: boolean;
  teams: number;
  /** The rookie draft's rounds: the league's draft_rounds. */
  rookieRounds: number;
  /** Every kicker taken, in order (none in a league with a K slot). */
  kickers: KickerPick[];
  /** Kickers taken past the rookie draft's last pick. */
  extraKickers: number;
  /** Rookies of the season's class taken. */
  rookiesTaken: number;
  picksMade: number;
  /** The rookie pick the next kicker taken stands for; null when they're all taken or the startup isn't one of
   *  kicker picks. */
  nextSlot: string | null;
}

export interface StartupReadInput {
  draft: Pick<ListedDraft, "season" | "start_time" | "settings" | "rounds">;
  picks: readonly Pick<SleeperDraftPick, "player_id" | "pick_no" | "round" | "roster_id" | "metadata">[];
  league: { roster_positions?: readonly string[] | null; settings?: Pick<SleeperLeague["settings"], "draft_rounds"> | null } | null | undefined;
  /** The user's call for this startup, from AppSettings.startupCalls. */
  call?: StartupClass | null;
  /** For the timing read of a startup with no start time. */
  now?: number;
}

const nameOf = (p: Pick<SleeperDraftPick, "metadata">): string =>
  [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || "Kicker";

/** The rookie pick kicker `n` (1 = first taken) stands for in a rookie draft of `teams` x `rounds`: 14 of 12 = 2.02. */
export function kickerSlot(n: number, teams: number, rounds: number): { round: number; inRound: number; slot: string } | null {
  if (!(n >= 1) || !(teams >= 1) || n > teams * rounds) return null;
  const round = Math.ceil(n / teams);
  const inRound = n - (round - 1) * teams;
  return { round, inRound, slot: slotLabel(round, inRound) };
}

/** One startup: which of the three it is, and its kickers numbered as rookie picks. */
export function readStartup(input: StartupReadInput): StartupRead {
  const { draft, league } = input;
  const teams = Number(draft.settings?.teams) || 0;
  const rr = Number(league?.settings?.draft_rounds);
  const rookieRounds = Number.isInteger(rr) && rr > 0 ? rr : DEFAULT_ROOKIE_ROUNDS;
  const kSlot = (league?.roster_positions ?? []).includes("K");
  const season = Number(draft.season);
  const draftStartsAt = Number.isFinite(season) ? nflDraftStart(season).getTime() : Infinity;
  const startedAt = Number(draft.start_time) || input.now || Date.now();
  const afterNflDraft = startedAt >= draftStartsAt;

  const made = [...input.picks].filter((p) => p.player_id).sort((a, b) => Number(a.pick_no) - Number(b.pick_no));
  const kickers: KickerPick[] = [];
  if (!kSlot) {
    for (const p of made) {
      if (p.metadata?.position !== "K") continue;
      const n = kickers.length + 1;
      const at = kickerSlot(n, teams, rookieRounds);
      const pickNo = Number(p.pick_no);
      const place = teams ? pickNo - (Number(p.round) - 1) * teams : pickNo;
      kickers.push({
        n,
        slot: at?.slot ?? null,
        round: at?.round ?? null,
        inRound: at?.inRound ?? null,
        playerId: String(p.player_id),
        name: nameOf(p),
        startupPickNo: pickNo,
        startupSlot: slotLabel(Number(p.round), place),
        takenBy: Number(p.roster_id),
      });
    }
  }
  const rookiesTaken = afterNflDraft
    ? made.filter((p) => String(p.metadata?.years_exp ?? "") === "0" && SKILL.has(String(p.metadata?.position ?? ""))).length
    : 0;
  const roundsMade = teams ? Math.floor(made.length / teams) : 0;

  let auto: StartupClass, basis: StartupBasis;
  if (kickers.length) { auto = "kickers"; basis = "kickers"; }
  else if (rookiesTaken) { auto = "rookies"; basis = "rookies"; }
  else if (roundsMade >= NEITHER_AFTER_ROUNDS) { auto = "ownPicks"; basis = "neither"; }
  else { auto = afterNflDraft ? "rookies" : kSlot ? "ownPicks" : "kickers"; basis = "timing"; }

  const call = input.call ?? null;
  const kind = call ?? auto;
  const slots = teams * rookieRounds;
  return {
    auto,
    basis,
    kind,
    call,
    kSlot,
    teams,
    rookieRounds,
    kickers,
    extraKickers: Math.max(0, kickers.length - slots),
    rookiesTaken,
    picksMade: made.length,
    nextSlot: kind === "kickers" ? kickerSlot(kickers.length + 1, teams, rookieRounds)?.slot ?? null : null,
  };
}

/** The user's rookie picks from the kickers their rosters took, in order. */
export function myKickerPicks(read: Pick<StartupRead, "kickers">, myRosterIds: ReadonlySet<number>): KickerPick[] {
  return read.kickers.filter((k) => k.slot && myRosterIds.has(k.takenBy));
}
