// ============================================================
// The user's mock of the coming NFL draft, read off his depth chart
// (2026-12-28). Pure, client-safe. The user: "a NFL Draft Mock Page that
// essentially shows you what i have predicited at every slot ... a Full Round
// 1 thru 7 look as well as a Running grid that shows How many QB's per Round
// How Many RB per round How many WR per round and how many TE per round", so
// he can "confirm that i dont have to many of certain positions etc being
// drafted during any singular stage of the draft".
//
// Nothing new is stored: every call is the one he makes on a team's pick strip
// (lib/depthChartBuilder.ts pickChoice: a draft add tied to the pick, or "not a
// skill player"), listed here for all 32 teams in the draft's order today
// (lib/nflDraftOrder.ts, with OverTheCap's projected compensatory picks). A
// round add he never tied to a pick ("Round 1 QB" in a room) is a call too: it
// counts in its round, and in "Day 3, round not set" for rounds 4–7.
// The screen: components/DataHub/DepthChartMock.tsx.
// ============================================================

import type { ContractSituationResponse, PickSlot } from "./contractSituation";
import { parseDraft, pickKey, pickRefOf, type DepthChartDoc, type DraftRound, type PickRef, type TeKind } from "./depthChartBuilder";
import { ROOM_POSITIONS, type RoomPos } from "./nflRooms";

export const MOCK_ROUNDS = [1, 2, 3, 4, 5, 6, 7] as const;

/** One pick of the coming draft with his call on it. */
export interface MockPick {
  key: string;
  ref: PickRef;
  slot: PickSlot;
  /** The team holding it now. */
  holder: number;
  /** His call: a position, "none" (not a skill player), or null (no call yet). */
  choice: RoomPos | "none" | null;
  /** The team whose room holds the add, when it isn't the holder's (the pick changed hands after he called it). */
  elsewhere: number | null;
  /** A TE call's kind (null = not set). */
  teKind: TeKind | null;
}

/** A round add in a room that isn't tied to a pick. */
export interface LooseAdd {
  teamId: number;
  pos: RoomPos;
  /** 1, 2, 3, or 4 = Day 3 (rounds 4–7, the round not set). */
  bucket: DraftRound;
  entry: string;
  teKind: TeKind | null;
}

export interface MockBoard {
  /** Every pick, in the draft's order (picks with no number yet last in their round). */
  picks: MockPick[];
  loose: LooseAdd[];
  /** Calls on a pick the list doesn't have (a pick since forfeited, or a chart for another order): shown as a count. */
  orphans: number;
}

/** The whole draft with his calls. Empty when the situation doesn't list that draft's picks. */
export function mockBoard(situation: Pick<ContractSituationResponse, "teams"> | null | undefined, season: number, doc: DepthChartDoc): MockBoard {
  // Pick key → the room holding its tied add; and the round adds tied to nothing.
  const tied = new Map<string, { pos: RoomPos; teamId: number }>();
  const loose: LooseAdd[] = [];
  for (const [team, rooms] of Object.entries(doc.rooms)) {
    for (const pos of ROOM_POSITIONS) {
      for (const entry of rooms[pos] ?? []) {
        const d = parseDraft(entry);
        if (!d) continue;
        if (d.pick) tied.set(d.key, { pos, teamId: Number(team) });
        else loose.push({ teamId: Number(team), pos, bucket: d.round, entry, teKind: pos === "TE" ? doc.teKinds?.[d.key] ?? null : null });
      }
    }
  }
  const notSkill = new Set(doc.notSkill ?? []);

  const picks: MockPick[] = [];
  const seen = new Set<string>();
  for (const t of situation?.teams ?? []) {
    for (const slot of t.picks.find((p) => p.year === season)?.list ?? []) {
      const ref = pickRefOf(slot);
      const key = pickKey(ref);
      seen.add(key);
      const at = tied.get(key);
      picks.push({
        key, ref, slot, holder: t.teamId,
        choice: at ? at.pos : notSkill.has(key) ? "none" : null,
        elsewhere: at && at.teamId !== t.teamId ? at.teamId : null,
        teKind: at?.pos === "TE" ? doc.teKinds?.[key] ?? null : null,
      });
    }
  }
  picks.sort((a, b) => a.slot.round - b.slot.round || (a.slot.overall ?? Infinity) - (b.slot.overall ?? Infinity) || a.holder - b.holder || (a.slot.comp ?? 0) - (b.slot.comp ?? 0));
  loose.sort((a, b) => a.bucket - b.bucket || a.teamId - b.teamId);
  const orphans = [...tied.keys(), ...notSkill].filter((k) => !seen.has(k)).length;
  return { picks, loose, orphans };
}

/** One row of the running grid. */
export interface MockCount {
  /** Picks in the round (0 for the loose Day 3 row and counted in the total). */
  picks: number;
  pos: Record<RoomPos, number>;
  /** Of the TE calls: receiving, blocking (the rest have no kind set). */
  teRec: number;
  teBlock: number;
  /** Called "not a skill player". */
  none: number;
  /** Picks with no call yet. */
  open: number;
  /** Of `pos`, the calls that are round adds not tied to a pick. */
  loose: number;
}

const emptyCount = (): MockCount => ({ picks: 0, pos: { QB: 0, RB: 0, WR: 0, TE: 0 }, teRec: 0, teBlock: 0, none: 0, open: 0, loose: 0 });

function addCall(c: MockCount, pos: RoomPos, kind: TeKind | null) {
  c.pos[pos]++;
  if (pos === "TE" && kind === "rec") c.teRec++;
  if (pos === "TE" && kind === "block") c.teBlock++;
}

export interface MockCounts {
  /** Rounds 1–7. */
  rounds: Record<number, MockCount>;
  /** Day 3 round adds not tied to a pick: the round isn't known. Null when he has none. */
  day3Loose: MockCount | null;
  total: MockCount;
}

/** How many of each position he has going in each round. A round add not tied to a pick counts in its round
 *  (rounds 1–3) or in `day3Loose`; a pick he hasn't called counts as open. */
export function mockCounts(board: MockBoard): MockCounts {
  const rounds: Record<number, MockCount> = Object.fromEntries(MOCK_ROUNDS.map((r) => [r, emptyCount()]));
  const total = emptyCount();
  let day3Loose: MockCount | null = null;
  for (const p of board.picks) {
    const c = rounds[p.slot.round];
    if (!c) continue;
    for (const x of [c, total]) {
      x.picks++;
      if (p.choice == null) x.open++;
      else if (p.choice === "none") x.none++;
      else addCall(x, p.choice, p.teKind);
    }
  }
  for (const a of board.loose) {
    const c = a.bucket < 4 ? rounds[a.bucket] : (day3Loose ??= emptyCount());
    for (const x of [c, total]) { addCall(x, a.pos, a.teKind); x.loose++; }
  }
  return { rounds, day3Loose, total };
}

// ── What drafts usually take ───────────────────────────────────────────────
// QB / RB / WR / TE taken per round in the 2017–2026 drafts (10): [average, fewest, most]. From nflverse's draft
// picks (.model-data/nflverse/draft_picks.json, scripts/model/fetch-draft-history.ts; fullbacks not counted). Shown
// beside his counts; a count above the most any of those drafts took is marked. Rerun after each draft:
//   npx jiti scripts/model/fetch-draft-history.ts   (prints this table)

export type Usual = readonly [avg: number, low: number, high: number];
export const USUAL_SEASONS = { first: 2017, last: 2026 } as const;
export const DRAFT_USUAL: Readonly<Record<number | "total", Readonly<Record<RoomPos, Usual>>>> = {
  1: { QB: [3.4, 1, 6], RB: [1.5, 0, 3], WR: [4.4, 2, 7], TE: [1.2, 0, 3] },
  2: { QB: [0.6, 0, 1], RB: [2.1, 0, 5], WR: [5.0, 3, 7], TE: [2.2, 1, 5] },
  3: { QB: [1.4, 0, 3], RB: [2.7, 1, 5], WR: [5.2, 2, 9], TE: [2.6, 1, 4] },
  4: { QB: [1.2, 0, 3], RB: [4.4, 1, 7], WR: [4.5, 2, 7], TE: [2.8, 0, 6] },
  5: { QB: [1.4, 0, 4], RB: [3.1, 1, 5], WR: [3.8, 2, 8], TE: [3.1, 0, 7] },
  6: { QB: [1.7, 0, 6], RB: [3.7, 0, 6], WR: [5.5, 1, 9], TE: [1.3, 0, 5] },
  7: { QB: [1.8, 0, 4], RB: [3.7, 0, 6], WR: [4.3, 2, 6], TE: [2.0, 0, 4] },
  total: { QB: [11.5, 9, 14], RB: [21.2, 13, 30], WR: [32.7, 28, 36], TE: [15.2, 11, 22] },
};

/** His count is more than any of those drafts took there. */
export const overUsual = (count: number, usual: Usual | undefined) => usual != null && count > usual[2];

// ── The pick's call as one select value ────────────────────────────────────

/** "", "QB", "RB", "WR", "TE", "TE:rec", "TE:block", "none". */
export function choiceValue(choice: RoomPos | "none" | null, teKind: TeKind | null): string {
  if (choice == null) return "";
  return choice === "TE" && teKind ? `TE:${teKind}` : choice;
}

export function parseChoiceValue(v: string): { choice: RoomPos | "none" | null; teKind: TeKind | null } {
  if (v === "TE:rec" || v === "TE:block") return { choice: "TE", teKind: v === "TE:rec" ? "rec" : "block" };
  if (v === "none") return { choice: "none", teKind: null };
  return { choice: (ROOM_POSITIONS as readonly string[]).includes(v) ? (v as RoomPos) : null, teKind: null };
}
