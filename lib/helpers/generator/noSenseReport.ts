// ============================================================
// The review of the "Makes no sense" answers (./noSense.ts), as a report a
// session reads to say which way the generator should change. Pure: the
// saved rows in, markdown lines out (scripts/model/finder-feedback-report.ts
// reads the rows and writes the file).
// ============================================================
// Each reason is set beside the check of the generator it is about and the
// setting to look at first (REASON_POINTS_AT: "none" where the generator
// has no such check, which is a rule to write, not a number to turn). Under
// each: how many answers, on which kind of team, what the flagged offers had
// in common (a pick as the best piece back, a pick past the window, a pick
// given), the numbers the generator gave them, and a few of the offers.
// The report names leaguemates: it is written under .model-data, never the
// repo.
// ============================================================

import { reasonId, reasonOf, type FeedbackPiece, type FeedbackSnapshot, type NoSenseAnswer } from "./noSense";

/** A saved answer as the table holds it (finder_feedback). */
export interface FeedbackRecord {
  league_id: string;
  partner_roster_id: number;
  offer_key: string;
  reasons: NoSenseAnswer[];
  offer: FeedbackSnapshot;
  created_at: string;
}

/** The generator's check a reason is about, and where to look first (null: it has no such check). */
export const REASON_POINTS_AT: Readonly<Record<string, { check: string; look: string | null }>> = {
  "me.overpay": { check: "How far behind the user may come out, at owners' prices", look: "generator.json userBehind (base 5%), youth (a player 24 or under held 15% over the market) and latePick (a pick past 2.06 under it: tradeBoard.ts seenShare, the lateForYoung cut); the edge column below is the market's" },
  "me.pushPicks": { check: "A pushing team's read of picks", look: "Contender weights 50 / 30 / 20 and the market's half (RESALE_SHARE); there is no rule against picks as the return for a team that is pushing" },
  "me.pushWeak": { check: "Positional depth after the trade", look: "at QB only: the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters); no other position is read" },
  "me.noRoom": { check: "Roster room", look: "dropCost and the Roster Crunch (rosterCuts.ts); openSpots" },
  "me.farPicks": { check: "Picks past the window", look: "generator.json window (share 0.25) and pastWindow: off for a Retool team; since 2026-12-05 a rebuild's window is never open, and no pick goes for a later pick (laterPick)" },
  "me.sfOneQb": { check: "The user's quarterback count in Superflex", look: "the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters)" },
  "me.tooManyQbs": { check: "The user's quarterback count in Superflex", look: "the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters)" },
  "me.oldWontStart": { check: "The aging-veteran rule", look: "lateVetRule, LATE_AGE and TARGET_START_CHANCE (40%); the named players' ages below" },
  "me.ownHisFirst": { check: "Helping an owner whose first-round pick the user holds", look: null },
  "me.injuredContending": { check: "Injuries", look: null },
  "me.rebuildGivingPicks": { check: "A rebuilding team giving picks", look: "league dues are the only cost on a pick given; there is no rule for the lane" },
  "me.dontNeed": { check: "Positional need", look: "at TE: the positional need rule (tradeBoard.ts unneededAt, generator.json posNeed: no TE in when as many as good are held as the league starts); at QB the quarterback room; elsewhere only the bench floor (FLOOR_SHARE 0.65)" },
  "me.fitsTimeline": { check: "Players the team is built around", look: "a player 24 or under not falling on the market is read as a pick is (tradeBoard.ts heldYoung, generator.json youth); the named players' ages below" },
  "me.timeline": { check: "How the team counts the seasons", look: "Direction's weights for the lane (teamDirection.ts YEAR_WEIGHTS)" },
  "them.overpay": { check: "The lowball line, at owners' prices", look: "generator.json maxBehind, youth (premium 15%) and latePick (70% / 50% / 35%); the edge column below is the market's" },
  "them.pushPicks": { check: "How a buyer reads picks", look: "BUYER_WEIGHTS 50 / 30 / 20 and theirFloorShare" },
  "them.pushWeak": { check: "His positional depth after the trade", look: "at QB only: the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters), on his side too; no other position is read" },
  "them.farPicks": { check: "Picks past his window", look: "the window rule is on the user's side only" },
  "them.sfOneQb": { check: "His quarterback count in Superflex", look: "the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters), on his side too" },
  "them.tankSecondContractRb": { check: "What a tanking owner wants back", look: "the seller rule (tradeBoard.ts sellerVetWhy, generator.json sellerVet: no RB 26+ to a likely seller or tanking team, no main piece 26+)" },
  "them.tooManyQbs": { check: "His quarterback count in Superflex", look: "the quarterback room (tradeBoard.ts qbRoomBreak, generator.json qbRoom: 3 capable = add none, 2 = only elite or cheap, never under 2 starters), on his side too" },
  "them.dontNeed": { check: "His positional need", look: "at TE: the positional need rule on his side (tradeBoard.ts unneededAt, generator.json posNeed); elsewhere the bench floor (FLOOR_SHARE)" },
  "them.timeline": { check: "How owners in his spot count the seasons", look: "otherProfile: by playoff odds (buyer / seller / either); for a seller, the seller rule (sellerVetWhy: no RB 26+, no main piece 26+)" },
  "overall.duesBadLeague": { check: "League dues, and the league's grade", look: "the weak-league dues wall (leagueDues.ts, generator.json duesWall: no dues paid ahead where the league grades D or F, 2026-12-05); a league too new to grade has none" },
  "overall.losingJob": { check: "A player's hold on his job", look: "nothing but the Avoid stance the answer sets (Job at risk before 2026-12-05)" },
};

const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};
const int = (x: number | null): string => (x == null ? "–" : Math.round(x).toLocaleString("en-US"));
const signed = (x: number | null): string => (x == null ? "–" : `${x >= 0 ? "+" : "−"}${int(Math.abs(x))}`);
const pct = (x: number | null, d = 0): string => (x == null ? "–" : `${(x * 100).toFixed(d)}%`);
const tally = (keys: readonly string[]): string => {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`).join(", ") || "–";
};

const pieceText = (p: FeedbackPiece): string =>
  p.kind === "player" ? `${p.name} (${p.pos ?? "?"}${p.age != null ? ` ${p.age}` : ""}, ${int(p.market)})` : `${p.name} (${int(p.market)})`;
const best = (pieces: readonly FeedbackPiece[]): FeedbackPiece | null => pieces.reduce<FeedbackPiece | null>((m, p) => (!m || p.market > m.market ? p : m), null);
const teamText = (o: FeedbackSnapshot): string =>
  o.me ? `${o.me.label}, ${o.me.lane}${o.me.byHand ? " (set by hand)" : ""}${o.me.tank ? ", tanking" : ""}, built for ${o.me.targetYear}${o.me.targetOpen ? " or later" : ""}` : "no direction saved";

/** What the offers flagged for one reason had in common. */
export interface ReasonFacts {
  id: string;
  label: string;
  answers: number;
  lanes: string;
  hisSpot: string;
  purposes: string;
  shapes: string;
  /** The best piece coming back is a pick; a pick coming back drafts after the season the team is built for; a pick is given. */
  pickIsBest: number;
  pickPastTarget: number;
  pickGiven: number;
  gain: number | null;
  theirs: number | null;
  chance: number | null;
  edge: number | null;
  positions: string;
  players: string;
}

export function reasonFacts(id: string, rows: readonly FeedbackRecord[]): ReasonFacts {
  const hits = rows.flatMap((r) => r.reasons.filter((a) => reasonId(a) === id).map((a) => ({ r, a })));
  const offers = hits.map((h) => h.r.offer);
  const named = hits.flatMap(({ r, a }) => (a.players ?? []).map((pid) => {
    const p = [...r.offer.give, ...r.offer.get].find((x) => x.kind === "player" && x.id === pid);
    return p ? `${p.name} (${p.pos ?? "?"}${p.age != null ? ` ${p.age}` : ""})` : pid;
  }));
  const [side, code] = id.split(".");
  return {
    id, label: reasonOf({ side: side as NoSenseAnswer["side"], code })?.label ?? id, answers: hits.length,
    lanes: tally(offers.map((o) => (o.me ? `${o.me.lane} for ${o.me.targetYear}${o.me.targetOpen ? "+" : ""}` : "?"))),
    hisSpot: tally(offers.map((o) => o.him?.label ?? "?")),
    purposes: tally(offers.map((o) => o.purpose)),
    shapes: tally(offers.map((o) => o.shape)),
    pickIsBest: offers.filter((o) => best(o.get)?.kind === "pick").length,
    pickPastTarget: offers.filter((o) => !!o.me && o.get.some((p) => p.kind === "pick" && (p.season ?? 0) > o.me!.targetYear)).length,
    pickGiven: offers.filter((o) => o.give.some((p) => p.kind === "pick")).length,
    gain: median(offers.map((o) => o.gain)), theirs: median(offers.map((o) => o.theirs)),
    chance: median(offers.map((o) => o.chance)), edge: median(offers.map((o) => o.edge)),
    positions: tally(hits.flatMap((h) => h.a.pos ?? [])),
    players: tally(named),
  };
}

/** The report, as markdown lines. `examples`: offers printed under each reason. */
export function feedbackReport(rows: readonly FeedbackRecord[], opts: { examples?: number; now?: number } = {}): string[] {
  const examples = opts.examples ?? 6;
  const out: string[] = [`# The Finder's "Makes no sense" answers`, ""];
  if (rows.length === 0) return [...out, "No answers saved yet."];
  const dates = rows.map((r) => r.created_at).sort();
  const picked = rows.reduce((s, r) => s + r.reasons.length, 0);
  out.push(
    `${rows.length} offers answered in ${new Set(rows.map((r) => r.league_id)).size} leagues, ${dates[0].slice(0, 10)} to ${dates[dates.length - 1].slice(0, 10)}; ${picked} reasons picked (${rows.filter((r) => r.reasons.length > 1).length} offers had more than one).`,
    `From a league's own board: ${rows.filter((r) => r.offer.from === "league").length}; from the All leagues list (the offer in short, no parts of the gain): ${rows.filter((r) => r.offer.from === "all").length}.`,
    "",
    "Every answer is an offer the generator showed. An offer it wrongly cut never reaches the user, so nothing here speaks to that.", "",
    "## By reason", "",
    "| Reason | Answers | Share of offers | The check it is about | Look first |", "| --- | --- | --- | --- | --- |",
  );
  const ids = [...new Set(rows.flatMap((r) => r.reasons.map(reasonId)))];
  const facts = ids.map((id) => reasonFacts(id, rows)).sort((a, b) => b.answers - a.answers || a.id.localeCompare(b.id));
  for (const f of facts) {
    const at = REASON_POINTS_AT[f.id];
    out.push(`| ${f.id}: ${f.label} | ${f.answers} | ${pct(f.answers / rows.length)} | ${at?.check ?? "?"} | ${at ? at.look ?? "**none: a rule to write**" : "?"} |`);
  }
  const together = tally(rows.filter((r) => r.reasons.length > 1).map((r) => r.reasons.map(reasonId).sort().join(" + ")));
  out.push("", `Picked together: ${together}.`, "");

  for (const f of facts) {
    const at = REASON_POINTS_AT[f.id];
    out.push(
      `## ${f.id}: ${f.label} (${f.answers})`, "",
      `- The check: ${at?.check ?? "?"}. Look first: ${at ? at.look ?? "none, the generator has no such check" : "?"}.`,
      `- The user's team: ${f.lanes}.`,
      `- The other owner: ${f.hisSpot}.`,
      `- What the offer was for: ${f.purposes}. Shapes: ${f.shapes}.`,
      `- A pick is the best piece coming back in ${f.pickIsBest}; a pick coming back drafts after the season the team is built for in ${f.pickPastTarget}; a pick is given in ${f.pickGiven}.`,
      `- The generator's numbers, middle offer: worth ${signed(f.gain)} to the user, ${signed(f.theirs)} to him, chance ${pct(f.chance, 1)}, the user's market edge ${pct(f.edge, 1)}.`,
      ...(f.positions !== "–" ? [`- Positions named: ${f.positions}.`] : []),
      ...(f.players !== "–" ? [`- Players named: ${f.players}.`] : []),
      "",
    );
    const hits = rows.filter((r) => r.reasons.some((a) => reasonId(a) === f.id)).slice(-examples);
    for (const r of hits) {
      const o = r.offer;
      const parts = o.parts
        ? ` (lineup ${signed(o.parts.now)} / ${signed(o.parts.next)} / ${signed(o.parts.after)}, later ${signed(o.parts.later)}, floor ${signed(o.parts.fit)}, market ${signed(o.parts.resale)}${o.parts.window ? `, past-window picks −${int(o.parts.window)}` : ""}${o.parts.cornerstone ? `, cornerstone ${signed(o.parts.cornerstone)}` : ""}${o.parts.dues ? `, dues −${int(o.parts.dues)}` : ""})`
        : "";
      out.push(
        `- **${o.leagueName}** (${teamText(o)}) to ${o.partnerName}${o.him?.label ? ` (${o.him.label}${o.him.likely ? `, likely ${o.him.tanking ? "seller" : o.him.likely}` : ""})` : ""}, ${r.created_at.slice(0, 10)}`,
        `  - Give ${o.give.map(pieceText).join(" + ")} for ${o.get.map(pieceText).join(" + ")}`,
        `  - Worth ${signed(o.gain)} to the user${parts}, ${signed(o.theirs)} to him; chance ${pct(o.chance, 1)}; edge ${pct(o.edge, 1)}`,
        ...(r.reasons.length > 1 ? [`  - Also picked: ${r.reasons.filter((a) => reasonId(a) !== f.id).map(reasonId).join(", ")}`] : []),
      );
    }
    out.push("");
  }
  return out;
}
