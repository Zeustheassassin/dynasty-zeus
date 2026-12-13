// @vitest-environment jsdom
// Startup draft plan S7 (2026-12-10): the Trade Calculator reads startup picks. The user, 12/09: "there are very
// frequently draftpick trades galore during a startup". While the selected league's startup isn't finished its picks
// are pieces on both sides, each worth the player it takes (lib/helpers/startupPicks.ts), and a trade that holds one
// gets the startup read in place of the Finder's.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { useState } from "react";
import type { SleeperLeague, SleeperRoster, SleeperUser } from "@/lib/types";
import { LeagueProvider } from "@/lib/LeagueContext";
import { plainPickOrder, startupPickModel, type StartupPickModel } from "@/lib/helpers/startupPicks";
import type { StartupPoolRow } from "@/lib/helpers/startupPool";
import type { OfferFrom } from "@/lib/helpers/generator/offerCheck";

const h = vi.hoisted(() => ({
  startup: null as unknown,
  /** What the Calculator asked useLeagueStartup for. */
  args: null as null | { practice?: unknown },
  /** The league's kept practice and its pick moves (hooks/usePracticeStartup.ts). */
  session: { kept: true } as unknown,
  movePicks: (() => null) as (moves: unknown) => string | null,
}));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));
vi.mock("@/hooks/useLeagueStartup", () => ({ useLeagueStartup: (args: { practice?: unknown }) => { h.args = args; return h.startup; } }));
vi.mock("@/hooks/usePracticeStartup", () => ({ usePracticeStartup: () => ({ session: h.session, movePicks: (m: unknown) => h.movePicks(m) }) }));
vi.mock("@/hooks/useBoardBase", () => ({
  useBoardBase: () => ({ engine: null, input: null, memory: {}, partners: [2], ignored: [], leagueId: "L1", myRosterId: 1, now: 0, dues: null, lastWeek: 17 }),
}));
vi.mock("@/components/contracts/ContractSituation", () => ({ ContractChips: () => null, TradeContractNote: () => null }));

import TradeCalculator from "@/components/tradeHub/TradeCalculator";
import { DraftNightProvider } from "@/lib/DraftNightContext";
import { NO_DRAFT_NIGHT } from "@/hooks/useDraftNight";
import type { LeagueDraftNight } from "@/lib/helpers/draftNight/draftNight";

const valueOf = (i: number) => Math.round(6000 * 0.96 ** (i - 1));
const POOL: StartupPoolRow[] = Array.from({ length: 40 }, (_, n) => {
  const i = n + 1;
  return {
    key: `p${i}`, kind: "player", playerId: `p${i}`, name: `Player ${i}`, pos: "WR", team: null, age: null,
    market: valueOf(i), model: valueOf(i), own: null, blend: valueOf(i), basis: "both", gap: 0, adp: i,
    rank: i, posRank: i, marketRank: i, modelRank: i, taken: false,
  };
});
// Two teams, ten rounds: the user (roster 1) holds the odd picks, Bob (roster 2) the even ones.
const ORDER = plainPickOrder(2, 10).map((o) => ({ ...o, draftSlot: 1, ownerRosterId: o.pickNo % 2 ? 1 : 2, originalRosterId: o.pickNo % 2 ? 1 : 2 }));
const MODEL: StartupPickModel = startupPickModel({ rows: POOL, teams: 2, order: ORDER, made: new Set(), myRosterIds: new Set([1]) });
const startupOn = () => ({ on: true, order: ORDER, pickModel: MODEL, pool: { rows: POOL }, stage: "pre" });
const startupOff = () => ({ on: false, order: null, pickModel: null, pool: null, stage: null });

const LEAGUE = { league_id: "L1", name: "New Startup", season: "2027", total_rosters: 2, roster_positions: ["QB", "BN"] } as unknown as SleeperLeague;
const ROSTERS = [{ roster_id: 1, owner_id: "me", players: [] }, { roster_id: 2, owner_id: "bob", players: [] }] as unknown as SleeperRoster[];
const USER = { user_id: "me" } as SleeperUser;

function Harness({ from = "me" as OfferFrom, onMark = vi.fn() }) {
  const [opp, setOpp] = useState<number | null>(null);
  const [give, setGive] = useState<string[]>([]);
  const [get, setGet] = useState<string[]>([]);
  const [givePicks, setGivePicks] = useState<string[]>([]);
  const [getPicks, setGetPicks] = useState<string[]>([]);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [all, setAll] = useState(false);
  const [calcFrom, setFrom] = useState<OfferFrom>(from);
  return (
    <LeagueProvider selectedLeague={LEAGUE} rosters={ROSTERS} users={{ me: "Me", bob: "Bob" }}>
      <TradeCalculator
        calcOpponentRosterId={opp} setCalcOpponentRosterId={setOpp}
        calcGive={give} setCalcGive={setGive} calcReceive={get} setCalcReceive={setGet}
        calcGivePicks={givePicks} setCalcGivePicks={setGivePicks} calcReceivePicks={getPicks} setCalcReceivePicks={setGetPicks}
        calcSearchA={a} setCalcSearchA={setA} calcSearchB={b} setCalcSearchB={setB}
        calcShowAllPlayers={all} setCalcShowAllPlayers={setAll}
        loadingCalcValues={false} allPicks={[]} user={USER}
        onMarkAttempted={onMark} sessionMarked={new Set()} onSessionMark={() => {}} openPlayer={() => {}}
        ignoredOwnerIds={[]} toggleIgnoredOwner={() => {}}
        calcFrom={calcFrom} setCalcFrom={setFrom}
      />
    </LeagueProvider>
  );
}
const chip = (title: RegExp) => screen.getByTitle(title);
const pickOwner = () => fireEvent.change(screen.getByRole("combobox", { name: "Owner" }), { target: { value: "2" } });

beforeEach(() => { h.startup = startupOn(); h.args = null; h.movePicks = () => null; });
afterEach(() => cleanup());

describe("Trade Calculator: startup picks (S7)", () => {
  it("lists each side's startup picks still to make, at what each is worth to the user", () => {
    render(<Harness />);
    expect(screen.getByText("Your startup picks")).toBeTruthy();
    // The user holds the odd picks: 1.01 (#1), 2.01 (#3) ...; the chip's value is the chart's "yours".
    expect(chip(/^Add 1\.01 \(/).getAttribute("title")).toBe(`Add 1.01 (${MODEL.picks[0].yours.toLocaleString("en-US")})`);
    expect(screen.queryByTitle(/^Add 1\.02 \(/)).toBeNull();
    expect(screen.queryByText("Their startup picks")).toBeNull();
    pickOwner();
    expect(screen.getByText("Their startup picks")).toBeTruthy();
    expect(chip(/^Add 1\.02 \(/)).toBeTruthy();
  });

  it("a trade of startup picks gets the startup read, not the Finder's, and isn't logged", () => {
    const onMark = vi.fn();
    render(<Harness onMark={onMark} />);
    pickOwner();
    // Pick 5 (3.01) and pick 19 (10.01) for Bob's pick 4 (2.02).
    fireEvent.click(chip(/^Add 3\.01 \(/));
    fireEvent.click(chip(/^Add 10\.01 \(/));
    fireEvent.click(chip(/^Add 2\.02 \(/));
    const read = MODEL.trade({ give: [5, 19], get: [4], from: "me" });
    expect(screen.getByText(read.headline)).toBeTruthy();
    expect(screen.getByText(read.summary)).toBeTruthy();
    expect(screen.getByText("Startup 3.01 (#5)")).toBeTruthy();
    expect(screen.getByText("Bob’s startup pick")).toBeTruthy();
    expect(screen.getByText(/Give 3\.01/)).toBeTruthy();
    expect(screen.getByText(/Get 2\.02/)).toBeTruthy();
    // A pick on a side is off that side's chips.
    expect(screen.queryByTitle(/^Add 3\.01 \(/)).toBeNull();
    // Not the Finder's screens, and no logging.
    expect(screen.getByText(/A trade of startup picks isn.t logged/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I sent this" })).toBeNull();
    expect(screen.queryByText("Why that chance of a yes")).toBeNull();
    expect(screen.queryByText("Both teams, season by season")).toBeNull();
    expect(onMark).not.toHaveBeenCalled();
  });

  it("reads an offer the other owner made as one to accept, counter or decline", () => {
    render(<Harness from="them" />);
    pickOwner();
    fireEvent.click(chip(/^Add 1\.01 \(/));
    fireEvent.click(chip(/^Add 10\.02 \(/));
    const read = MODEL.trade({ give: [1], get: [20], from: "them" });
    expect(read.kind).toBe("decline");
    expect(screen.getByText("Decline")).toBeTruthy();
  });

  it("finds a startup pick by its round and place in the search", () => {
    render(<Harness />);
    const box = screen.getByRole("textbox", { name: "Add one of your players or picks" });
    fireEvent.change(box, { target: { value: "4.01" } });
    const option = screen.getByRole("button", { name: /Startup 4\.01 \(#7\)/ });
    expect(within(option).getByText("Startup pick")).toBeTruthy();
    fireEvent.click(option);
    expect(screen.getByText("Your startup pick")).toBeTruthy();
  });

  it("with no startup under way there are no startup picks, and the Calculator is as it was", () => {
    h.startup = startupOff();
    render(<Harness />);
    pickOwner();
    expect(screen.queryByText("Your startup picks")).toBeNull();
    expect(screen.queryByText("Their startup picks")).toBeNull();
    expect(screen.queryByText(/This league.s startup is/)).toBeNull();
  });

  // Practice draft plan P4: the Calculator's startup picks follow a practice startup the app follows, and a trade of
  // them can be made in the practice (never logged).
  it("reads the practice only while the app follows it", () => {
    render(<Harness />);
    expect(h.args?.practice).toBeNull();
    cleanup();
    const night = { leagueId: "L1", row: { kind: "startup", practice: true } } as unknown as LeagueDraftNight;
    render(<DraftNightProvider value={{ ...NO_DRAFT_NIGHT, practices: [night] }}><Harness /></DraftNightProvider>);
    expect(h.args?.practice).toBe(h.session);
  });

  it("a trade of a practice's startup picks is made in the practice, and never logged", () => {
    h.startup = { ...startupOn(), practice: h.session };
    const moves: unknown[] = [];
    h.movePicks = (m) => { moves.push(m); return null; };
    const onMark = vi.fn();
    render(<Harness onMark={onMark} />);
    expect(screen.getByText(/Practice startup\./)).toBeTruthy();
    expect(screen.queryByText(/This league.s startup is/)).toBeNull();
    pickOwner();
    fireEvent.click(chip(/^Add 3\.01 \(/));
    fireEvent.click(chip(/^Add 2\.02 \(/));
    fireEvent.click(screen.getByRole("button", { name: "Make this trade in the practice" }));
    expect(moves).toEqual([[{ pickNo: 5, toRosterId: 2 }, { pickNo: 4, toRosterId: 1 }]]);
    expect(screen.getByText("Done: 2 picks changed teams in the practice.")).toBeTruthy();
    // The picks leave the sides (they have changed teams), and nothing is logged.
    expect(screen.queryByText("Startup 3.01 (#5)")).toBeNull();
    expect(onMark).not.toHaveBeenCalled();
  });

  it("says why when the practice refuses the trade, and keeps the pieces", () => {
    h.startup = { ...startupOn(), practice: h.session };
    h.movePicks = () => "Pick 3.01 is made already: only a pick still to come can move.";
    render(<Harness />);
    pickOwner();
    fireEvent.click(chip(/^Add 3\.01 \(/));
    fireEvent.click(chip(/^Add 2\.02 \(/));
    fireEvent.click(screen.getByRole("button", { name: "Make this trade in the practice" }));
    expect(screen.getByText("Pick 3.01 is made already: only a pick still to come can move.")).toBeTruthy();
    expect(screen.getByText("Startup 3.01 (#5)")).toBeTruthy();
  });
});
