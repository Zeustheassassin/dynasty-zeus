import { describe, it, expect } from "vitest";
import {
  applyLinkWrite, candidateText, compareRookie, notHimWrite, pickWrite, planSleeperLinks, resetWrite, searchRookies,
  type LinkableProspect, type SleeperRookie,
} from "@/lib/scouting/sleeperLink";

// The Sleeper link (migration 110). The real cases below are from the user's 2026 class against
// Sleeper's player map on 2026-11-28: 59 of 62 linked by themselves, each the right player.

const NOW = "2026-11-28T12:00:00Z";

const rookie = (id: string, name: string, over: Partial<SleeperRookie> = {}): SleeperRookie => ({
  player_id: id, name, position: "WR", fantasy_positions: ["WR"], college: "Ohio State", birth_date: null,
  team: null, active: true, rookie_year: 2027, ...over,
});
const prospect = (id: string, name: string, over: Partial<LinkableProspect> = {}): LinkableProspect => ({
  id, name, position: "WR", school: "Ohio State", birthday: null, draft_class_year: 2027, ...over,
});
const plan = (ps: LinkableProspect[], rs: SleeperRookie[], year = 2027) => planSleeperLinks(ps, year, rs, NOW);
const row = (p: ReturnType<typeof plan>, id: string) => p.rows.find((r) => r.prospect.id === id)!;

describe("compareRookie: what links by itself", () => {
  it("same name + his school, or same name + his birthday, of his class", () => {
    expect(compareRookie(prospect("a", "Jeremiah Smith"), rookie("1", "Jeremiah Smith"), 2027)).toMatchObject({ why: "same_name", school: true, sure: true });
    expect(compareRookie(prospect("a", "Jeremiah Smith", { school: "Miami", birthday: "2005-11-29" }), rookie("1", "Jeremiah Smith", { birth_date: "2005-11-29" }), 2027))
      .toMatchObject({ school: false, birthday: true, sure: true });
  });

  it("2026: name + school carry a birthday Sleeper has differently (Ja'Kobi Lane)", () => {
    const c = compareRookie(
      prospect("a", "Ja'Kobi Lane", { school: "USC", birthday: "2004-08-05", draft_class_year: 2026 }),
      rookie("13293", "Ja'Kobi Lane", { college: "USC", birth_date: "2004-05-05", rookie_year: 2026 }), 2026);
    expect(c).toMatchObject({ why: "same_name", school: true, birthday: false, sure: true });
  });

  it("suffixes and accents don't matter (KC Concepcion Jr., Trebor Peña)", () => {
    expect(compareRookie(prospect("a", "KC Concepcion", { school: "Texas A&M" }), rookie("1", "KC Concepcion Jr.", { college: "Texas A&M" }), 2027)?.sure).toBe(true);
    expect(compareRookie(prospect("a", "Trebor Pena", { school: "Penn State" }), rookie("1", "Trebor Peña", { college: "Penn State" }), 2027)).toMatchObject({ why: "same_name", sure: true });
  });

  it("a nickname or a spelling needs his school AND his birthday", () => {
    const p = prospect("a", "Nick Singleton", { position: "RB", school: "Penn State", birthday: "2004-01-06" });
    const both = rookie("1", "Nicholas Singleton", { position: "RB", fantasy_positions: ["RB"], college: "Penn State", birth_date: "2004-01-06" });
    expect(compareRookie(p, both, 2027)).toMatchObject({ why: "nickname", sure: true });
    expect(compareRookie(p, { ...both, birth_date: null }, 2027)).toMatchObject({ why: "nickname", sure: false });
  });

  it("same name alone, another school, or no class on Sleeper isn't sure", () => {
    expect(compareRookie(prospect("a", "Mark Fletcher Jr.", { position: "RB", school: "Miami" }), rookie("13271", "Mark Fletcher", { position: "RB", fantasy_positions: ["RB"], college: null, rookie_year: null }), 2027))
      .toMatchObject({ why: "same_name", school: null, sure: false });
    expect(compareRookie(prospect("a", "Chris Johnson", { school: "Clemson" }), rookie("1", "Chris Johnson", { college: "East Carolina" }), 2027)?.sure).toBe(false);
    expect(compareRookie(prospect("a", "Chris Johnson"), rookie("1", "Chris Johnson", { rookie_year: 2026 }), 2027)?.sure).toBe(false);
  });

  it("a teammate sharing a last or first name, or a near name at another school, isn't a candidate", () => {
    expect(compareRookie(prospect("a", "Jayce Brown", { school: "LSU" }), rookie("1", "Barion Brown", { college: "LSU" }), 2027)).toBeNull();
    expect(compareRookie(prospect("a", "Max LeBlanc", { position: "TE" }), rookie("1", "Max Klare", { position: "TE", fantasy_positions: ["TE"] }), 2027)).toBeNull();
    expect(compareRookie(prospect("a", "Cam Williams", { school: "Notre Dame" }), rookie("1", "CJ Williams", { college: "Stanford" }), 2027)).toBeNull();
  });

  it("an RB Sleeper lists as a fullback, or a WR it lists at RB, still compares", () => {
    const c = compareRookie(prospect("a", "Eli Heidenreich", { school: "Navy" }), rookie("13423", "Eli Heidenreich", { position: "RB", fantasy_positions: ["RB"], college: "Navy" }), 2027);
    expect(c?.sure).toBe(true);
  });
});

describe("planSleeperLinks", () => {
  it("links each sure match, writes it, and counts the class", () => {
    const p = plan(
      [prospect("a", "Jeremiah Smith"), prospect("b", "Bryant Wesco", { school: "Clemson" }), prospect("c", "Nobody Yet")],
      [rookie("10", "Jeremiah Smith"), rookie("11", "Bryant Wesco", { college: "Clemson" }), rookie("12", "Someone Else"), rookie("13", "Old Class", { rookie_year: 2026 })],
    );
    expect(p.counts).toEqual({ linked: 2, pick: 0, broken: 0, maybe: 0, waiting: 1 });
    expect(p.linkedBy).toEqual({ auto: 2, user: 0 });
    expect(p.listed).toBe(3);
    expect(p.writes).toEqual([
      { id: "a", sleeper_id: "10", sleeper_link: { by: "auto", at: NOW, name: "Jeremiah Smith" } },
      { id: "b", sleeper_id: "11", sleeper_link: { by: "auto", at: NOW, name: "Bryant Wesco" } },
    ]);
    expect(row(p, "a")).toMatchObject({ state: "linked", by: "auto", linked: { player_id: "10" } });
  });

  it("2026: the sure CJ Williams wins over the near E.J. Williams", () => {
    const p = plan(
      [prospect("a", "CJ Williams", { school: "Stanford", birthday: "2003-10-23", draft_class_year: 2026 })],
      [rookie("13554", "CJ Williams", { college: "Stanford", birth_date: "2003-10-23", rookie_year: 2026 }),
        rookie("13805", "E.J. Williams", { college: "Stanford", rookie_year: 2026 })],
      2026,
    );
    expect(row(p, "a")).toMatchObject({ state: "linked", linked: { player_id: "13554" } });
  });

  it("two prospects sure of one rookie, or one prospect sure of two, go to the user", () => {
    const twice = plan([prospect("a", "Jeremiah Smith"), prospect("b", "Jeremiah Smith", { draft_class_year: 2027 })], [rookie("10", "Jeremiah Smith")]);
    expect(twice.writes).toEqual([]);
    expect(twice.counts.pick).toBe(2);
    const twins = plan([prospect("a", "Sam Twin")], [rookie("10", "Sam Twin"), rookie("11", "Sam Twin")]);
    expect(row(twins, "a")).toMatchObject({ state: "pick" });
    expect(row(twins, "a").candidates).toHaveLength(2);
  });

  it("only a no-class first-year player looking like him is a maybe, never linked", () => {
    const p = plan([prospect("a", "Hollywood Smothers", { position: "RB", school: "Texas" })],
      [rookie("13283", "Hollywood Smothers", { position: "RB", fantasy_positions: ["RB"], college: null, rookie_year: null })]);
    expect(row(p, "a").state).toBe("maybe");
    expect(p.writes).toEqual([]);
  });

  it("keeps a link while Sleeper lists the id by its old name or one that fits", () => {
    const linked = prospect("a", "Hollywood Smothers", { sleeper_id: "13283", sleeper_link: { by: "user", at: NOW, name: "Daylan Smothers" } });
    const p = plan([linked], [rookie("13283", "Daylan Smothers")]);
    expect(row(p, "a")).toMatchObject({ state: "linked", by: "user" });
    expect(p.writes).toEqual([]);
    // A suffix added since still fits.
    const p2 = plan([prospect("b", "Mark Fletcher", { sleeper_id: "9", sleeper_link: { by: "auto", name: "Mark Fletcher" } })], [rookie("9", "Mark Fletcher Jr.")]);
    expect(row(p2, "b").state).toBe("linked");
  });

  it("drops an automatic link that no longer holds and re-matches him", () => {
    const stale = prospect("a", "Jeremiah Smith", { sleeper_id: "10", sleeper_link: { by: "auto", name: "Jeremiah Smith", not: ["7"] } });
    const gone = plan([stale], []);
    expect(gone.writes).toEqual([{ id: "a", sleeper_id: null, sleeper_link: { not: ["7"] } }]);
    expect(row(gone, "a").state).toBe("waiting");
    const moved = plan([stale], [rookie("10", "Duplicate Twin"), rookie("20", "Jeremiah Smith")]);
    expect(moved.writes).toEqual([{ id: "a", sleeper_id: "20", sleeper_link: { by: "auto", at: NOW, name: "Jeremiah Smith", not: ["7"] } }]);
  });

  it("a link the user picked moves to a sure replacement, else shows broken and stays", () => {
    const mine = prospect("a", "Jeremiah Smith", { sleeper_id: "10", sleeper_link: { by: "user", name: "Jeremiah Smith" } });
    const broken = plan([mine], [rookie("21", "Jeremiah Smith", { college: "Miami" })]);
    expect(row(broken, "a")).toMatchObject({ state: "broken", by: "user", linked: null });
    expect(row(broken, "a").candidates.map((c) => c.rookie.player_id)).toEqual(["21"]);
    expect(broken.writes).toEqual([]);
    const fixed = plan([mine], [rookie("20", "Jeremiah Smith")]);
    expect(fixed.writes).toEqual([{ id: "a", sleeper_id: "20", sleeper_link: { by: "auto", at: NOW, name: "Jeremiah Smith" } }]);
  });

  it("never offers an id linked in another class, or one the user ruled out", () => {
    const p = plan(
      [prospect("a", "Jeremiah Smith"), prospect("x", "Other", { draft_class_year: 2028, sleeper_id: "10" }),
        prospect("b", "Bryant Wesco", { school: "Clemson", sleeper_link: { not: ["11"] } })],
      [rookie("10", "Jeremiah Smith"), rookie("11", "Bryant Wesco", { college: "Clemson" })],
    );
    expect(row(p, "a").state).toBe("waiting");
    expect(row(p, "b").state).toBe("waiting");
    expect(p.writes).toEqual([]);
  });

  it("a weaker candidate the sure link took isn't offered to anyone else", () => {
    // Alone, Smyth (same school, a letter off) would be a candidate for him.
    expect(compareRookie(prospect("b", "Jeremiah Smyth"), rookie("10", "Jeremiah Smith"), 2027)).toMatchObject({ why: "spelling", sure: false });
    const p = plan([prospect("a", "Jeremiah Smith"), prospect("b", "Jeremiah Smyth")], [rookie("10", "Jeremiah Smith")]);
    expect(row(p, "a").state).toBe("linked");
    expect(row(p, "b")).toMatchObject({ state: "waiting", candidates: [] });
  });
});

describe("the user's calls", () => {
  const p = prospect("a", "Jeremiah Smith", { sleeper_id: "10", sleeper_link: { by: "auto", name: "Jeremiah Smith", not: ["5", "11"] } });

  it("This is him links by the user and takes him off the not list", () => {
    expect(pickWrite(p, rookie("11", "Jeremiah Smith"), NOW)).toEqual({ id: "a", sleeper_id: "11", sleeper_link: { by: "user", at: NOW, name: "Jeremiah Smith", not: ["5"] } });
  });

  it("Not him unlinks him when it's his link, else only rules the id out", () => {
    expect(notHimWrite(p, "10")).toEqual({ id: "a", sleeper_id: null, sleeper_link: { not: ["5", "11", "10"] } });
    expect(notHimWrite(p, "12")).toEqual({ id: "a", sleeper_id: "10", sleeper_link: { by: "auto", name: "Jeremiah Smith", not: ["5", "11", "12"] } });
  });

  it("Start over forgets both; applyLinkWrite reads the result", () => {
    const w = resetWrite(p);
    expect(w).toEqual({ id: "a", sleeper_id: null, sleeper_link: null });
    expect(applyLinkWrite(p, w)).toMatchObject({ sleeper_id: null, sleeper_link: null, name: "Jeremiah Smith" });
  });

  it("the picker searches his class and the no-class players, leaving out linked ids", () => {
    const rs = [rookie("1", "Daylan Smothers"), rookie("2", "Dan Smothers", { rookie_year: null }), rookie("3", "Ty Smothers", { rookie_year: 2026 }), rookie("4", "Al Smothers")];
    expect(searchRookies("smoth", 2027, rs, new Set(["4"])).map((r) => r.player_id)).toEqual(["1", "2"]);
    expect(searchRookies("s", 2027, rs, new Set())).toEqual([]);
  });

  it("candidateText says how a candidate compares", () => {
    const c = compareRookie(prospect("a", "Ja'Kobi Lane", { school: "USC", birthday: "2004-08-05" }), rookie("1", "Ja'Kobi Lane", { college: "USC", birth_date: "2004-05-05" }), 2027)!;
    expect(candidateText(c)).toBe("Same name · USC (his school) · born 2004-05-05 (not his birthday)");
    const m = compareRookie(prospect("a", "Mark Fletcher Jr.", { position: "RB" }), rookie("2", "Mark Fletcher", { position: "RB", fantasy_positions: ["RB"], college: null, rookie_year: null }), 2027)!;
    expect(candidateText(m)).toBe("Same name · no college on Sleeper · no class on Sleeper");
  });
});
