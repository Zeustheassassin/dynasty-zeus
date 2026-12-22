// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import PlayerChartingBoard from "@/components/scouting/wr/PlayerChartingBoard";
import TEChartingBoard from "@/components/scouting/te/TEChartingBoard";
import RBChartingBoard from "@/components/scouting/rb/RBChartingBoard";
import QBChartingBoard from "@/components/scouting/qb/QBChartingBoard";
import { buildWRModel } from "@/lib/scouting/aggregateMerge";
import type { OverviewData } from "@/components/scouting/overview/ProspectOverview";
import type { Prospect } from "@/lib/types";

// Follow-up F5 (2026-12-04): the charting boards were restyled, and every charting button had to keep saving
// exactly what it saved before. This walks each board's play logger: every button showing on a fresh play, then
// every button that one opens, three clicks deep, pressing Log Play after each path, and keeps the row each path
// would save (or "blocked" when Log Play is off). The snapshot was taken on the boards before the restyle; a
// change to it is a change to what charting saves, so update it (-u) only for a deliberate change to charting.

const { TABLES, INSERTS } = vi.hoisted(() => ({
  TABLES: {} as Record<string, Record<string, unknown>[]>,
  INSERTS: [] as { table: string; row: Record<string, unknown> }[],
}));

vi.mock("@/lib/supabaseclient", () => {
  function query(table: string) {
    const filters: [string, unknown][] = [];
    let inserted: Record<string, unknown> | null = null;
    const rows = () => (TABLES[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "order", "range", "limit", "is", "not", "gte", "lte", "neq", "or", "update", "upsert", "delete"]) {
      q[m] = () => q;
    }
    q.insert = (row: Record<string, unknown>) => {
      inserted = { ...row, id: `new${INSERTS.length}`, created_at: "2026-11-27T12:00:00Z" };
      INSERTS.push({ table, row });
      return q;
    };
    q.eq = (k: string, v: unknown) => { filters.push([k, v]); return q; };
    q.single = () => Promise.resolve({ data: inserted ?? rows()[0] ?? null, error: null });
    q.maybeSingle = q.single;
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null, count: rows().length }).then(ok, bad);
    return q;
  }
  return {
    supabase: {
      from: (t: string) => query(t),
      rpc: () => Promise.resolve({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    },
  };
});
vi.mock("@/components/scouting/qb/QBOverviewPanel", () => ({ default: () => null }));
vi.mock("@/components/scouting/qb/QBPlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/wr/PlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/te/TEPlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/rb/RBPlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectOverview", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectScorePieces", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectProduction", () => ({ default: () => null }));
vi.mock("@/components/scouting/shared/RoleFields", () => ({ ShouldPlayField: () => null, WillPlayPostSelect: () => null }));

type Pos = "WR" | "TE" | "RB" | "QB";
const PLAY_TABLE: Record<Pos, string> = { WR: "route_plays", TE: "te_plays", RB: "rb_plays", QB: "qb_plays" };

function renderBoard(pos: Pos) {
  const prospect = { id: "p", name: "Test Player", position: pos, school: "State", draft_class_year: 2027 } as Prospect;
  const common = { prospect, initialGameId: "g1", onBack: vi.fn(), onDataChanged: vi.fn(), overviewData: {} as OverviewData, allProspects: [] };
  if (pos === "WR") return render(<PlayerChartingBoard {...common} wrModel={buildWRModel([])} />);
  if (pos === "TE") return render(<TEChartingBoard {...common} allGames={[]} leaguePlays={[]} />);
  if (pos === "RB") return render(<RBChartingBoard {...common} allGames={[]} leaguePlays={[]} />);
  return render(<QBChartingBoard {...common} allGames={[]} />);
}

// The logger's own buttons: not the save row, the play list's edit / delete or its filter by kind of play
// (PlayList.tsx, 2026-12-22: it changes which plays show, never what is saved), or anything outside the logger.
const SKIP = /^(Log Play|Save Edit|Cancel|…|✎|✕)$|^(Edit|Delete) play/;
const PLAY_FILTER = '[aria-label="Show plays"]';
const nameOf = (b: Element) => (b.textContent ?? "").replace(/\s+/g, " ").trim();

/** Log Play, found by its text (getByRole is far too slow for a sweep of hundreds of plays). */
function logButton(): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].find((x) => nameOf(x) === "Log Play");
  if (!b) throw new Error("no Log Play button");
  return b;
}

function loggerRoot(): HTMLElement {
  let el = logButton().parentElement!;
  while (el.parentElement && !el.parentElement.querySelector('[aria-label="Hide games list"]')) el = el.parentElement;
  return el;
}

/** The logger's buttons, keyed "name#n" (n = its place among buttons of that name, top to bottom). */
function choices(): Map<string, HTMLButtonElement> {
  const out = new Map<string, HTMLButtonElement>();
  const seen = new Map<string, number>();
  for (const b of loggerRoot().querySelectorAll("button")) {
    const name = nameOf(b);
    if (SKIP.test(name) || b.closest(PLAY_FILTER)) continue;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    out.set(`${name}#${n}`, b as HTMLButtonElement);
  }
  return out;
}

// When a path leaves Log Play off, these finish the play, one at a time until it turns on (each skipped once it
// is on), with any "pick one to log" row answered with its first choice after every step.
const FINISH: Record<Pos, string[]> = {
  WR: ["Caught ✓#0"],
  TE: ["Curl#0", "Yes#0", "✓ Caught#0", "Movement#0", "✓ Success#0"],
  RB: ["✓ SUCCESS#0", "Caught ✓#0"],
  // The QB throw opens on WR / U10 Center / On Target / Caught / Zone (2026-12-08), so clicking those would undo
  // them: the route, then whatever a path turned off.
  QB: ["curl#0", "High#0", "man#0", "Left#0", "Step Up#0", "Strong Side#0"],
};

/** Answers each "pick one to log" row with its first choice. */
function answerPickers() {
  for (let i = 0; i < 12; i++) {
    const row = [...loggerRoot().querySelectorAll('[role="group"]')].find((g) => /pick one to log/.test(g.textContent ?? ""));
    const first = row?.querySelector("button");
    if (!first) return;
    fireEvent.click(first);
  }
}

function finish(pos: Pos) {
  answerPickers();
  for (const key of FINISH[pos]) {
    if (!logButton().disabled) return;
    const b = choices().get(key);
    if (b) fireEvent.click(b);
    answerPickers();
  }
}

const stable = (row: Record<string, unknown>) =>
  JSON.stringify(Object.fromEntries(Object.entries(row).filter(([k]) => k !== "user_id" && k !== "game_id").sort(([a], [b]) => a.localeCompare(b))));

async function sweep(pos: Pos, maxDepth: number): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function fresh() {
    cleanup();
    renderBoard(pos);
    await screen.findByText(/Logging:/);
  }
  function click(path: string[]): boolean {
    for (const key of path) {
      const b = choices().get(key);
      if (!b) return false;
      fireEvent.click(b);
    }
    return true;
  }
  /** Log Play after `path`; false when it was off (the board is then rendered afresh). */
  async function logAfter(path: string[]): Promise<void> {
    const label = path.join(" > ");
    let finished = false;
    if (logButton().disabled) { finish(pos); finished = true; }
    if (logButton().disabled) { out[label] = "blocked"; await fresh(); return; }
    const n = INSERTS.length;
    fireEvent.click(logButton());
    await waitFor(() => expect(INSERTS.length).toBe(n + 1));
    expect(INSERTS[n].table).toBe(PLAY_TABLE[pos]);
    out[label] = `${finished ? "finished " : ""}${stable(INSERTS[n].row)}`;
    await waitFor(() => logButton());
  }
  async function explore(path: string[], known: Set<string>, depth: number) {
    // What this path shows beyond what its parent showed.
    if (!click(path)) { out[path.join(" > ")] = "missing"; await fresh(); return; }
    const shown = [...choices().keys()];
    const opened = shown.filter((k) => !known.has(k)).sort();
    await logAfter(path);
    if (depth >= maxDepth || opened.length === 0) return;
    const nextKnown = new Set([...known, ...shown]);
    for (const key of opened) await explore([...path, key], nextKnown, depth + 1);
  }
  await fresh();
  const base = [...choices().keys()].sort();
  out["(fresh play)"] = base.join(" | ");
  const known = new Set(base);
  for (const key of base) await explore([key], known, 1);
  return out;
}

beforeEach(() => {
  INSERTS.length = 0;
  localStorage.clear();
  TABLES.scouting_games = [{
    id: "g1", user_id: "u", prospect_id: "p", season_year: 2026, opponent: "Rival", game_slot: 1,
    game_type: "regular", created_at: "2026-11-20T12:00:00Z", count_in_sample: true,
  }];
  for (const t of Object.values(PLAY_TABLE)) TABLES[t] = [];
});
afterEach(() => cleanup());

describe("every charting button saves what it saved before the F5 restyle", () => {
  for (const pos of ["WR", "TE", "RB", "QB"] as const) {
    it(`${pos} board`, async () => {
      const saved = await sweep(pos, 3);
      expect(saved).toMatchSnapshot();
    }, 180_000);
  }
});
