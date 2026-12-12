import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseConsensusCsv, reviewConsensus, type ConsensusProspect, type ConsensusRow } from "../../../lib/scouting/consensusBoard";
import { LAST_PICK, projectedCapital, projectedPickWindow } from "../../../lib/scouting/dynastyScore";
import {
  DRAFTABLE_RANK,
  consensusFileKey,
  consensusHistory,
  consensusKeep,
  consensusMarkLines,
  consensusMarks,
  consensusMoveOf,
  consensusMoveText,
  consensusMovers,
  consensusTrailText,
  consensusUnlisted,
  keptUpload,
  parseConsensusUpload,
  type ConsensusUpload,
  type ConsensusUploadRow,
} from "../../../lib/scouting/consensusHistory";

// Stage W1 of the 2026-12-12 plan: every consensus upload kept, a prospect's
// trail through them, Rising / Falling, and the list's names not on his lists.

// Midday UTC, so the local day is the same in any US time zone.
const NOV5 = "2026-11-05T18:00:00.000Z";
const NOV27 = "2026-11-27T18:00:00.000Z";
const DEC12 = "2026-12-12T18:00:00+00:00"; // as the database writes it
const DEC12_Z = "2026-12-12T18:00:00.000Z";

const pr = (id: string, name: string, position: string, school: string | null, extra: Partial<ConsensusProspect> = {}): ConsensusProspect =>
  ({ id, name, position, school, draft_class_year: 2027, consensus_class: 2027, consensus_at: DEC12_Z, consensus_rank: null, ...extra });
const up = (id: string, at: string, ranks: Record<string, number | null>, rows: ConsensusUploadRow[] | null, classYear = 2027): ConsensusUpload =>
  ({ id, classYear, at, fileName: rows ? `${id}.csv` : null, ranks: new Map(Object.entries(ranks)), rows });
const row = (rank: number, name: string, position: string, school: string | null, id?: string): ConsensusUploadRow =>
  ({ rank, name, position, school, ...(id ? { id } : {}) });

describe("parseConsensusUpload", () => {
  it("reads a row as the database returns it", () => {
    const u = parseConsensusUpload({
      id: "u1", class_year: 2027, uploaded_at: DEC12, file_name: "consensus-2027.csv",
      ranks: { a: 40, b: null, c: "x" },
      rows: [{ rank: 40, name: "Cam Coleman", position: "WR", school: "Texas", id: "a" }, { rank: 0, name: "Bad" }, { rank: 211, name: "Luke Lindenmeyer", position: "TE", school: "" }],
    })!;
    expect(u.classYear).toBe(2027);
    expect([...u.ranks]).toEqual([["a", 40], ["b", null], ["c", null]]);
    expect(u.rows).toEqual([
      { rank: 40, name: "Cam Coleman", position: "WR", school: "Texas", id: "a" },
      { rank: 211, name: "Luke Lindenmeyer", position: "TE", school: null },
    ]);
  });
  it("keeps null rows (the carried-over upload) and refuses what isn't an upload", () => {
    expect(parseConsensusUpload({ id: "u1", class_year: 2027, uploaded_at: NOV27, file_name: null, ranks: {}, rows: null })!.rows).toBeNull();
    expect(parseConsensusUpload({ id: "u1", class_year: 2027, uploaded_at: "nope", ranks: {} })).toBeNull();
    expect(parseConsensusUpload({ id: "u1", class_year: 2027, uploaded_at: NOV27, ranks: [] })).toBeNull();
    expect(parseConsensusUpload(null)).toBeNull();
  });
});

describe("consensusKeep", () => {
  const csv = ["Rank,Player Name,Position,College", "3,Colin Simmons,EDGE,Texas", "19,Cam Coleman,WR,Texas", "1111,Jake Garcia,QB,Michigan", "211,Luke Lindenmeyer,TE,Nebraska"].join("\n");
  const prospects = [pr("cole", "Cam Coleman", "WR", "Texas"), pr("garcia", "Jake Garcia", "QB", "Furman"), pr("none", "Not Listed", "TE", "Iowa")];

  it("splits the file by skill position and puts each ticked prospect on his row", () => {
    const { rows } = parseConsensusCsv(csv);
    const review = reviewConsensus(rows, prospects, 2027);
    const keep = consensusKeep("consensus-2027.csv", rows, review, new Set(["cole"]));
    expect(keep.rows).toEqual([
      { rank: 19, name: "Cam Coleman", position: "WR", school: "Texas", id: "cole" },
      { rank: 1111, name: "Jake Garcia", position: "QB", school: "Michigan" }, // unticked: saved to no one
      { rank: 211, name: "Luke Lindenmeyer", position: "TE", school: "Nebraska" },
    ]);
    expect(keep.otherRows).toEqual([{ rank: 3, name: "Colin Simmons", position: "EDGE", school: "Texas" }]);
    expect(keep.fileName).toBe("consensus-2027.csv");
    // What the save leaves: the whole class, ranked or null.
    const kept = keptUpload("u9", 2027, DEC12, keep, prospects, new Map([["cole", 19]]));
    expect([...kept.ranks].sort()).toEqual([["cole", 19], ["garcia", null], ["none", null]]);
  });

  it("gives the same file the same key and a changed one another", () => {
    const a: ConsensusRow[] = [{ rank: 1, name: "A", position: "QB", school: "X" }, { rank: 2, name: "B", position: "WR", school: null }];
    expect(consensusFileKey(a)).toBe(consensusFileKey(a.map((r) => ({ ...r }))));
    expect(consensusFileKey(a)).not.toBe(consensusFileKey([{ ...a[0], rank: 3 }, a[1]]));
    expect(consensusFileKey(a)).not.toBe(consensusFileKey([a[1], a[0]]));
  });
});

describe("consensusHistory", () => {
  // Three kept uploads; the newest is the one on the board.
  const riser = pr("riser", "Ryan Wingo", "WR", "Texas", { consensus_rank: 29 });
  const steady = pr("steady", "Nick Marsh", "WR", "Indiana", { consensus_rank: 33 });
  const faller = pr("faller", "Kewan Lacy", "RB", "Ole Miss", { consensus_rank: 90 });
  const dropped = pr("dropped", "Jake Garcia", "QB", "Furman");
  const added = pr("added", "Luke Lindenmeyer", "TE", "Nebraska", { consensus_class: null, consensus_at: null }); // added since Dec 12
  const lopez = pr("lopez", "Gio Lopez", "QB", "Wake Forest", { draft_class_year: 2028, consensus_class: null, consensus_at: null });
  const prospects = [riser, steady, faller, dropped, added, lopez];
  const uploads = [
    up("u3", DEC12, { riser: 29, steady: 33, faller: 90, dropped: null }, [
      row(29, "Ryan Wingo", "WR", "Texas", "riser"), row(33, "Nick Marsh", "WR", "Indiana", "steady"), row(90, "Kewan Lacy", "RB", "Mississippi", "faller"),
      row(205, "Luke Lindenmeyer", "TE", "Nebraska"), row(279, "Gio Lopez", "QB", "Wake Forest"), row(400, "Brand New", "RB", "Toledo"),
      row(1111, "Jake Garcia", "QB", "Michigan"),
    ]),
    up("u1", NOV5, { riser: 60, steady: 41, faller: 60, dropped: 300 }, null), // carried over: ranks only
    up("u2", NOV27, { riser: 40, steady: 40, faller: 61, dropped: 310 }, [
      row(40, "Ryan Wingo", "WR", "Texas", "riser"), row(211, "Luke Lindenmeyer", "TE", "Nebraska"), row(279, "Gio Lopez", "QB", "Wake Forest"),
    ]),
  ];
  const h = consensusHistory(uploads, prospects);

  it("lays out each class's times, oldest first", () => {
    expect(h.times.get(2027)).toEqual([NOV5, NOV27, DEC12]);
    expect(h.uploads.map((u) => u.id)).toEqual(["u1", "u2", "u3"]);
  });

  it("reads a prospect's rank on each upload he was part of, the newest off the board", () => {
    expect(h.trails.get("riser")).toEqual([{ at: NOV5, rank: 60 }, { at: NOV27, rank: 40 }, { at: DEC12, rank: 29 }]);
    expect(h.trails.get("dropped")).toEqual([{ at: NOV5, rank: 300 }, { at: NOV27, rank: 310 }, { at: DEC12, rank: null }]);
    expect(consensusTrailText(h.trails.get("riser")!)).toBe("#60 Nov 5 → #40 Nov 27 → #29 Dec 12");
    expect(consensusTrailText(h.trails.get("dropped")!)).toBe("#300 Nov 5 → #310 Nov 27 → off Dec 12");
  });

  it("reads one added since by his name on the list, and nothing off an upload whose names weren't kept", () => {
    expect(h.trails.get("added")).toEqual([{ at: NOV27, rank: 211, byName: true }, { at: DEC12, rank: 205, byName: true }]);
    // No mark beside a number the board doesn't show for him.
    expect(consensusMarks(h, added, 205)).toBeNull();
  });

  it("calls a move real only outside the picks the old rank was averaged over", () => {
    const times = h.times.get(2027);
    // #40 → #29: the old window is 30–50.
    expect(consensusMoveOf(h.trails.get("riser"), times, "last")).toMatchObject({ kind: "up", places: 11, real: true, was: 40, now: 29 });
    // #40 → #33: inside it.
    expect(consensusMoveOf(h.trails.get("steady"), times, "last")).toMatchObject({ kind: "up", places: 7, real: false });
    // #61 → #90: the old window is 46–76.
    expect(consensusMoveOf(h.trails.get("faller"), times, "last")).toMatchObject({ kind: "down", places: -29, real: true });
    expect(consensusMoveOf(h.trails.get("dropped"), times, "last")).toMatchObject({ kind: "off", real: true, was: 310, now: null });
    expect(consensusMoveOf(h.trails.get("added"), times, "first")).toBeNull(); // not known on Nov 5
    // The size of a move: the projected capital gained or lost at his position.
    expect(consensusMoveOf(h.trails.get("riser"), times, "last", "WR")!.capital).toBeCloseTo(projectedCapital(29, "WR") - projectedCapital(40, "WR"), 10);
    expect(consensusMoveOf(h.trails.get("dropped"), times, "last", "QB")!.capital).toBeCloseTo(-1 - projectedCapital(310, "QB"), 10);
    expect(consensusMoveText(consensusMoveOf(h.trails.get("riser"), times, "last")!)).toBe("▲11 since Nov 27 (was #40)");
    expect(consensusMoveText(consensusMoveOf(h.trails.get("riser"), times, "first")!)).toBe("▲31 since Nov 5 (was #60)");
    expect(consensusMoveText(consensusMoveOf(h.trails.get("dropped"), times, "last")!)).toBe("off the list since Nov 27 (was #310)");
  });

  it("doesn't count a move between two ranks past the draft", () => {
    // The last rank with a draftable pick among those it is averaged over.
    expect(projectedPickWindow(DRAFTABLE_RANK).from).toBeLessThanOrEqual(LAST_PICK);
    expect(projectedPickWindow(DRAFTABLE_RANK + 1).from).toBeGreaterThan(LAST_PICK);
    const deep = pr("deep", "Deep Board", "RB", "Toledo", { consensus_rank: 1038 });
    const in_ = pr("in", "Into Range", "RB", "Ohio", { consensus_rank: 330 });
    const late = pr("late", "Late Add", "TE", "Iowa", { consensus_rank: 973 });
    const hist = consensusHistory([up("a", NOV27, { deep: 401, in: 900, late: null }, []), up("b", DEC12, { deep: 1038, in: 330, late: 973 }, [])], [deep, in_, late]);
    const t = hist.times.get(2027);
    expect(consensusMoveOf(hist.trails.get("deep"), t, "last", "RB")).toMatchObject({ kind: "down", real: false, capital: 0 });
    expect(consensusMoveOf(hist.trails.get("in"), t, "last", "RB")).toMatchObject({ kind: "up", real: true });
    expect(consensusMoveOf(hist.trails.get("late"), t, "last", "TE")).toMatchObject({ kind: "new", real: false, capital: 0 });
  });

  it("sorts Rising and Falling by the projected capital gained or lost", () => {
    const m = consensusMovers(h, prospects, 2027, "last")!;
    expect(m.wasAt).toBe(NOV27);
    expect(m.rising.map((x) => x.id)).toEqual(["riser", "steady", "added"]); // 40→29, 40→33, 211→205
    expect(m.falling.map((x) => x.id)).toEqual(["faller"]);
    expect(m.dropped.map((x) => x.id)).toEqual(["dropped"]);
    const first = consensusMovers(h, prospects, 2027, "first")!;
    expect(first.wasAt).toBe(NOV5);
    expect(first.rising.map((x) => x.id)).toEqual(["riser", "steady"]); // 60→29, 41→33
    expect(first.falling.map((x) => x.id)).toEqual(["faller"]); // 60→90
  });

  it("gives the tooltip his trail and both moves", () => {
    const marks = consensusMarks(h, riser, 29)!;
    expect(consensusMarkLines(marks)).toEqual([
      "Consensus: #60 Nov 5 → #40 Nov 27 → #29 Dec 12",
      "Since the last upload: ▲11 since Nov 27 (was #40)",
      "Since the first kept: ▲31 since Nov 5 (was #60)",
    ]);
    expect(consensusMarks(h, riser, 30)).toBeNull(); // the board shows another rank
    expect(consensusMarks(h, dropped, null)!.last).toMatchObject({ kind: "off" });
  });

  it("lists the newest upload's names no prospect answers to, in any class", () => {
    const u = consensusUnlisted(h, prospects.filter((p) => p.id !== "added"), 2027, "last")!;
    expect(u.map((x) => [x.row.rank, x.row.name, x.was, x.note])).toEqual([
      [205, "Luke Lindenmeyer", 211, undefined],
      // Gio Lopez is on the 2028 list: not here.
      [400, "Brand New", null, undefined],                       // not on the Nov 27 list
      [1111, "Jake Garcia", null, "your Jake Garcia is at Furman"],
    ]);
    // Once he is added, his row is answered.
    expect(consensusUnlisted(h, prospects, 2027, "last")!.map((x) => x.row.name)).toEqual(["Brand New", "Jake Garcia"]);
    // Against the carried-over upload there is nothing to read a name's old rank from.
    expect(consensusUnlisted(h, prospects, 2027, "first")!.every((x) => x.was === undefined)).toBe(true);
  });

  it("notes a prospect a name may be: another skill position, or another first name, at the same school", () => {
    const te = pr("te", "Jordan Washington", "TE", "Washington");
    const boobie = pr("boobie", "Boobie Feaster", "WR", "USC");
    const hist = consensusHistory([up("u1", DEC12, { te: null, boobie: null }, [
      row(701, "Jordan Washington", "RB", "Washington"), row(88, "Ethan Feaster", "WR", "USC"),
    ])], [te, boobie]);
    expect(consensusUnlisted(hist, [te, boobie], 2027, "last")!.map((x) => x.note)).toEqual([
      "may be your Boobie Feaster", "may be your Jordan Washington (TE)",
    ]);
  });

  it("frees a row whose prospect was deleted: the same player added again keeps his history", () => {
    const again = pr("new-id", "Ryan Wingo", "WR", "Texas", { consensus_class: null, consensus_at: null });
    const hist = consensusHistory(uploads, [again, steady]);
    expect(hist.trails.get("new-id")).toEqual([{ at: NOV27, rank: 40, byName: true }, { at: DEC12, rank: 29, byName: true }]);
  });

  it("reads the board against the kept uploads when the save on the board wasn't kept", () => {
    const LATER = "2027-01-16T18:00:00.000Z";
    const p = pr("riser", "Ryan Wingo", "WR", "Texas", { consensus_rank: 20, consensus_at: LATER });
    const hist = consensusHistory(uploads, [p]);
    expect(hist.times.get(2027)).toEqual([NOV5, NOV27, DEC12, LATER]);
    expect(consensusMarks(hist, p, 20)!.last).toMatchObject({ kind: "up", was: 29, now: 20, real: true });
    expect(consensusTrailText(hist.trails.get("riser")!)).toBe("#60 Nov 5, 2026 → #40 Nov 27, 2026 → #29 Dec 12, 2026 → #20 Jan 16");
  });

  it("has nothing to move against with one upload", () => {
    const hist = consensusHistory([uploads[0]], prospects);
    expect(consensusMovers(hist, prospects, 2027, "last")).toBeNull();
    expect(consensusMarkLines(consensusMarks(hist, riser, 29))).toEqual([]);
    expect(consensusUnlisted(hist, prospects, 2028, "last")).toBeNull();
  });
});

describe("migration 139", () => {
  const sql = readFileSync(join(__dirname, "../../../supabase/migrations/139_prospect_consensus_uploads.sql"), "utf8");
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  it("grants the table and the function explicitly, under owner-only RLS, and destroys nothing", () => {
    expect(code).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON public\.prospect_consensus_uploads TO authenticated/);
    expect(code).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(code).toMatch(/USING \(auth\.uid\(\) = user_id\)/);
    expect(code).toMatch(/REVOKE EXECUTE ON FUNCTION public\.save_prospect_consensus_upload\(integer, jsonb, jsonb, jsonb, text, text\) FROM PUBLIC, anon/);
    expect(code).toMatch(/SECURITY INVOKER/);
    expect(code).not.toMatch(/\b(DROP|TRUNCATE)\b/);
    expect(code).not.toMatch(/\bDELETE FROM\b/);
  });
  it("saves the ranks through migration 109's function and carries the board's upload over once", () => {
    expect(code).toMatch(/PERFORM public\.save_prospect_consensus\(p_class, p_ranks\)/);
    expect(code).toMatch(/ON CONFLICT \(user_id, class_year, uploaded_at\) DO NOTHING/);
  });
});
