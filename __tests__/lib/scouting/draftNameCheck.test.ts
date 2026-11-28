import { describe, it, expect } from "vitest";
import {
  draftNameCheck, editDistance, pairedWithPick, pairWhy, pairWhyText, restUndrafted, type NameCheckProspect,
} from "@/lib/scouting/draftNameCheck";
import { surprisePicks, type UdfaRow } from "@/lib/scouting/surprisePicks";
import type { DraftPickRow } from "@/lib/nflDraft";

// Stage 4 of the 2026-11-27 positional value plan: after the draft, both sides
// of what didn't match, side by side, and the likely pairs.

const pick = (overall: number, name: string, position: string, college: string | null = null, team = "Jets"): DraftPickRow => ({
  year: 2027, overall, round: Math.min(7, Math.ceil(overall / 32)), pick: ((overall - 1) % 32) + 1, nfl_team_id: null, nfl_team: team,
  position, name, college,
});
const prospect = (id: string, name: string, position: string, more: Partial<NameCheckProspect> = {}): NameCheckProspect => ({
  id, name, position, school: "State", draft_class_year: 2027, overall_rank: null, draft_round: null, draft_pick: null, draft_team: null, ...more,
});
const udfa = (otc_id: number, player: string, position: string, team: string, is_active = true): UdfaRow => ({
  otc_id, player, position, team, is_active, contract_type: "UDFA", draft_year: 2027, draft_round: null,
});

function check(picks: DraftPickRow[], prospects: NameCheckProspect[], udfas: UdfaRow[] = []) {
  const s = surprisePicks(2027, picks, udfas, prospects, new Map(), false);
  return draftNameCheck(2027, picks, udfas, prospects, s.rows);
}

describe("editDistance", () => {
  it("counts letters added, dropped or swapped, stopping past the cap", () => {
    expect(editDistance("kamari", "kamarie")).toBe(1);
    expect(editDistance("jaylen", "jaylin")).toBe(1);
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("short", "muchlongername", 2)).toBe(3);
  });
});

describe("pairWhy", () => {
  const d = (name: string, position: string, college: string | null = null) => ({ name, position, college });
  const b = (name: string, position: string, school: string | null = "State") => ({ name, position, school });

  it("a nickname: same last name and position, at his school or with a related first name", () => {
    expect(pairWhy(d("Nick Singleton", "RB", "Penn State"), b("Nicholas Singleton", "RB", "Penn St."))).toBe("nickname");
    expect(pairWhy(d("Boobie Feaster", "RB", "Mississippi State"), b("Ethan Feaster", "RB", "Mississippi State"))).toBe("nickname");
    expect(pairWhy(d("Cam Ward", "QB"), b("Cameron Ward", "QB", null))).toBe("nickname"); // a signing: no college, the first names relate
    expect(pairWhy(d("Boobie Feaster", "RB"), b("Ethan Feaster", "RB"))).toBeNull(); // no school to say so, unrelated first names
    expect(pairWhy(d("Nick Singleton", "WR", "Penn State"), b("Nicholas Singleton", "RB", "Penn State"))).toBeNull(); // another position
  });

  it("a spelling a letter or two apart, at his position or school", () => {
    expect(pairWhy(d("Kamarie Smith", "WR"), b("Kamari Smith", "WR"))).toBe("spelling");
    expect(pairWhy(d("Jaylin Washington", "TE", "Iowa"), b("Jaylen Washington", "WR", "Iowa"))).toBe("spelling");
    expect(pairWhy(d("Jaylin Washington", "TE", "Ohio"), b("Jaylen Washington", "WR", "Iowa"))).toBeNull();
    expect(pairWhy(d("Ty Lee", "WR"), b("Ty Leo", "WR"))).toBeNull(); // too short to call
  });

  it("a last name that changed: same first name, position and school", () => {
    expect(pairWhy(d("Jordan Smith-Hill", "WR", "Texas"), b("Jordan Smith", "WR", "Texas"))).toBe("last_name");
    expect(pairWhy(d("Jordan Smith-Hill", "WR", "Ohio"), b("Jordan Smith", "WR", "Texas"))).toBeNull();
  });

  it("the same name (a name two on the board share), and nothing alike", () => {
    expect(pairWhy(d("Sam Hand Jr.", "WR"), b("Sam Hand", "TE"))).toBe("same_name");
    expect(pairWhy(d("Chris Bell", "WR", "Louisville"), b("Devin Voisin", "WR", "Louisville"))).toBeNull();
    expect(pairWhyText("nickname")).toBe("Same last name and position, another first name");
  });
});

describe("draftNameCheck", () => {
  it("sets a drafted name beside the board's players no pick went to, in OVR order, and pairs the near-misses", () => {
    const picks = [pick(20, "Makai Lemon", "Wide Receiver", "USC"), pick(165, "Nick Singleton", "Running Back", "Penn State"), pick(220, "Late Guy", "Tight End", "Iowa")];
    const prospects = [
      prospect("ml", "Makai Lemon", "WR", { overall_rank: 3 }),
      prospect("ns", "Nicholas Singleton", "RB", { school: "Penn State", overall_rank: 25 }),
      prospect("zz", "Zed Nobody", "QB", { overall_rank: 9 }),
      prospect("un", "Unranked Guy", "WR"),
    ];
    const c = check(picks, prospects);
    expect(c.complete).toBe(true);
    expect(c.unmatched.map((r) => r.name)).toEqual(["Nick Singleton", "Late Guy"]);
    expect(c.board.map((b) => b.id)).toEqual(["zz", "ns", "un"]);
    expect(c.pairs.map((p) => [p.draft.name, p.board.id, p.why])).toEqual([["Nick Singleton", "ns", "nickname"]]);
    expect([...pairedWithPick(c)]).toEqual(["ns"]);
    // "Mark the rest undrafted" leaves him for the user, until his pair is set aside.
    expect(restUndrafted(c).map((r) => r.id)).toEqual(["zz", "un"]);
    expect(restUndrafted(c, new Set([c.pairs[0].key])).map((r) => r.id)).toEqual(["zz", "ns", "un"]);
  });

  it("once Same player saves the pick on him, he holds it and both sides drop him", () => {
    const picks = [pick(165, "Nick Singleton", "Running Back", "Penn State"), pick(220, "Late Guy", "Tight End")];
    const c = check(picks, [prospect("ns", "Nicholas Singleton", "RB", { school: "Penn State", draft_round: 6, draft_pick: 165, draft_team: "Jets" })]);
    expect(c.unmatched.map((r) => r.name)).toEqual(["Late Guy"]);
    expect(c.board).toEqual([]);
    expect(c.pairs).toEqual([]);
  });

  it("before the draft is finished there's nothing to mark undrafted", () => {
    const c = check([pick(10, "Early Pick", "Wide Receiver")], [prospect("a", "Somebody", "WR")]);
    expect(c.complete).toBe(false);
    expect(restUndrafted(c)).toEqual([]);
  });

  it("a board player matching a signing by name is signed there, and isn't paired with a drafted pick", () => {
    const picks = [pick(200, "Kamarie Smith", "Wide Receiver"), pick(220, "Late Guy", "Tight End")];
    const prospects = [prospect("ks", "Kamari Smith", "WR", { overall_rank: 40 })];
    const c = check(picks, prospects, [udfa(1, "Kamari Smith", "WR", "Bills")]);
    expect(c.board[0].signed).toEqual({ team: "Bills", released: false, byHand: false });
    expect(c.pairs).toEqual([]);
    expect(restUndrafted(c)).toEqual([{ id: "ks", draft_team: "Bills" }]);
  });

  it("pairs a signing spelled another way; marked undrafted at its team, he counts as signed there", () => {
    const picks = [pick(220, "Late Guy", "Tight End")];
    const signing = [udfa(7, "Jaylin Washington", "WR", "Bills", false)];
    const before = check(picks, [prospect("jw", "Jaylen Washington", "WR")], signing);
    expect(before.pairs.map((p) => [p.draft.name, p.board.id, p.why])).toEqual([["Jaylin Washington", "jw", "spelling"]]);
    expect(pairedWithPick(before).size).toBe(0); // a signing doesn't hold back "Mark the rest undrafted"
    const after = check(picks, [prospect("jw", "Jaylen Washington", "WR", { draft_round: 8, draft_team: "Bills" })], signing);
    expect(after.pairs).toEqual([]);
    expect(after.unmatched.map((r) => r.name)).toEqual(["Late Guy"]);
    expect(after.board[0].signed).toEqual({ team: "Bills", released: true, byHand: true });
  });

  it("doesn't pair a pick whose player is on the board in another class", () => {
    const picks = [pick(50, "Nick Singleton", "Running Back", "Penn State"), pick(220, "Late Guy", "Tight End")];
    const c = check(picks, [
      prospect("other", "Nick Singleton", "RB", { draft_class_year: 2028 }),
      prospect("ns", "Nicholas Singleton", "RB", { school: "Penn State" }),
    ]);
    expect(c.unmatched[0]).toMatchObject({ name: "Nick Singleton", why: "other_class" });
    expect(c.pairs).toEqual([]);
  });

  it("pairs a name two board players share with each of them", () => {
    const c = check([pick(10, "Sam Hand", "Wide Receiver"), pick(220, "Late Guy", "Tight End")],
      [prospect("a", "Sam Hand", "WR", { overall_rank: 5 }), prospect("b", "Sam Hand", "WR", { overall_rank: 60 })]);
    expect(c.pairs.map((p) => [p.board.id, p.why])).toEqual([["a", "same_name"], ["b", "same_name"]]);
  });
});
