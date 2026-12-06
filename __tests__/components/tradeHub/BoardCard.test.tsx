// @vitest-environment jsdom
// The Trade Finder's screen pieces (Finder rework stage 25): a card on the board, the board read owner by owner, the
// stance picker, and the taps on why an offer came back with a no.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, renderHook, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import { applyLaneOverride } from "@/lib/helpers/direction/teamDirection";
import { buildTradeBoard, GENERATOR_MODEL, type BoardInput, type GeneratorModel } from "@/lib/helpers/generator/tradeBoard";
import { encodeDeclineReasons, parseDeclineReasons } from "@/lib/helpers/generator/offerMemory";
import { STANCE_NO_END } from "@/lib/helpers/generator/stances";
import type { TradeAttempt } from "@/lib/types";

const POSITIONS = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const fixture = vi.hoisted(() => ({ players: {} as Record<string, { position: string; age: number; full_name: string; years_exp: number; team?: string }> }));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => fixture.players }));
vi.mock("@/components/contracts/ContractSituation", () => ({ ContractChips: () => null, TradeContractNote: () => null }));

import BoardCard, { type BoardCardProps } from "@/components/tradeHub/BoardCard";
import type { PriceTimingModel } from "@/lib/helpers/priceTiming/priceTiming";
import PriceWindows, { TimingChip, TimingNotes } from "@/components/tradeHub/PriceTiming";
import DeclineReasonTaps from "@/components/tradeHub/DeclineReasonTaps";
import { StancePicker } from "@/components/shared/StancePicker";
import { useTradeBoard } from "@/hooks/useTradeBoard";

afterEach(cleanup);

const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false };

function league() {
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = [1.25, 1.15, 1.05, 0.95, 0.8, 0.65].map((lv, t) => ({
    roster_id: t + 1,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${String.fromCharCode(97 + n)}`;
      const tilt = pos === "WR" ? (t % 2 ? 1.35 : 0.7) : pos === "RB" ? (t % 2 ? 0.7 : 1.35) : 1;
      fixture.players[id] = { position: pos, age: 23 + ((n * 3 + t) % 9), full_name: `Player ${id}`, years_exp: 4, team: "KC" };
      dynasty[id] = Math.round(lv * tilt * (6200 - 430 * n));
      redraft[id] = Math.round(lv * tilt * (5000 - 380 * n));
      return id;
    }),
  }));
  const picks = [2027, 2028].flatMap((season) => [1, 2].flatMap((round) => rosters.map((r) => ({ season, round, roster_id: r.roster_id, owner_id: r.roster_id }))));
  const odds = [{ playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 }];
  const inp: AppDirectionInput = {
    league: { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } },
    rosters, picks, players: fixture.players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, odds[i]])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft,
    pickValues: { "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700, "2027-2": 1300, "2028-2": 1100 },
  };
  const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)! })!;
  const input: BoardInput = { engine, myRosterId: 3, rosters, picks, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE };
  // The same league with the user's team set to Sell by hand: since 2026-12-05 the read calls it Rising (top half next
  // season), and a team built for next season takes no pick back.
  const sellDirections = appLeagueDirections(inp)!;
  sellDirections.teams.set(3, applyLaneOverride(sellDirections.teams.get(3)!, "sell", null));
  const seller: BoardInput = { ...input, engine: appValueEngine({ ...inp, directions: sellDirections })! };
  return { engine, input, seller };
}

describe("BoardCard", () => {
  const { engine, input } = league();
  const board = buildTradeBoard(input);
  // A trade with a player on each side, so every control is on the card.
  const trade = board.trades.find((t) => t.give.some((a) => a.kind === "player") && t.get.some((a) => a.kind === "player")) ?? board.trades[0];
  const handlers = () => ({
    onSetStance: vi.fn(), onOpenPlayer: vi.fn(), onOpenRoster: vi.fn(), onOpenInCalculator: vi.fn(),
    onSent: vi.fn(async () => {}), onDiscard: vi.fn(), previewTradeSimulation: vi.fn(() => null),
  });
  const card = (h: ReturnType<typeof handlers>, extra: {
    sent?: boolean; at?: number; stances?: Record<string, { stance: "want" | "avoid" | "low"; until: string }>;
    onSetOwnerHold?: BoardCardProps["onSetOwnerHold"]; ownerHoldOf?: BoardCardProps["ownerHoldOf"];
  } = {}) => render(
    <BoardCard
      trade={trade} engine={engine} oppName="Sam" myRosterId={3} at={extra.at ?? Date.UTC(2026, 11, 20)} teams={6}
      pickLabel={(a) => `${a.season} Rd ${a.round}`} stances={extra.stances ?? {}} sent={extra.sent ?? false}
      onSetOwnerHold={extra.onSetOwnerHold} ownerHoldOf={extra.ownerHoldOf} {...h}
    />
  );

  it("shows the chance he says yes, both sides' pieces, the market and the lineup points of both teams", () => {
    expect(board.trades.length).toBeGreaterThan(0);
    card(handlers());
    expect(screen.getByRole("button", { name: "Sam" })).toBeTruthy();
    const pct = trade.accept.chance < 0.095 ? `${(trade.accept.chance * 100).toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(trade.accept.chance * 100)}%`;
    expect(screen.getAllByText(pct).length).toBeGreaterThan(0);
    expect(screen.getByText("You give")).toBeTruthy();
    expect(screen.getByText("You get")).toBeTruthy();
    for (const a of [...trade.give, ...trade.get]) if (a.kind === "player") expect(screen.getByRole("button", { name: a.name })).toBeTruthy();
    expect(screen.getByText("Market, best piece weighted")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("You")).toBeTruthy();
    expect(within(table).getByText("Sam")).toBeTruthy();
    // The three seasons the engine reads (the fixture runs on the market stand-in, so the first is a season, not "Rest of season").
    for (const season of engine.seasons.slice(1)) expect(within(table).getByText(String(season))).toBeTruthy();
    expect(screen.getByText(/Worth to you/)).toBeTruthy();
  });

  it("logs the offer in one tap, discards it, and opens it in the Calculator", async () => {
    const h = handlers();
    card(h);
    fireEvent.click(screen.getByRole("button", { name: "I sent this" }));
    await waitFor(() => expect(h.onSent).toHaveBeenCalledWith(trade));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(h.onDiscard).toHaveBeenCalledWith(trade);
    fireEvent.click(screen.getByRole("button", { name: "Calculator" }));
    expect(h.onOpenInCalculator).toHaveBeenCalledWith(trade);
    fireEvent.click(screen.getByRole("button", { name: "Sam" }));
    expect(h.onOpenRoster).toHaveBeenCalledWith(trade.partnerRosterId);
  });

  it("can't be logged twice once it is marked as sent", () => {
    const h = handlers();
    card(h, { sent: true });
    const button = screen.getByRole("button", { name: "✓ Logged as sent" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("sets a stance from the card: the holds too on the user's player, Want, Avoid and Lower than market on his", () => {
    const h = handlers();
    const mine = trade.give.find((a) => a.kind === "player"), his = trade.get.find((a) => a.kind === "player");
    if (!mine || mine.kind !== "player" || !his || his.kind !== "player") return;
    card(h, { stances: { [his.id]: { stance: "want", until: STANCE_NO_END } } });
    const mySelect = screen.getByLabelText(`Your stance on ${mine.name}`) as HTMLSelectElement;
    expect([...mySelect.options].map((o) => o.value)).toEqual(["", "hold30", "holdseason", "holddraft", "holdnext", "want", "avoid", "low"]);
    fireEvent.change(mySelect, { target: { value: "want" } });
    expect(h.onSetStance).toHaveBeenCalledWith(mine.id, "want");
    const hisSelect = screen.getByLabelText(`Your stance on ${his.name}`) as HTMLSelectElement;
    expect([...hisSelect.options].map((o) => o.value)).toEqual(["", "want", "avoid", "low"]);
    expect(hisSelect.value).toBe("want");
    fireEvent.change(hisSelect, { target: { value: "" } });
    expect(h.onSetStance).toHaveBeenCalledWith(his.id, null);
  });

  it("sets the owner's hold on his player, not on the user's (holds.ts)", () => {
    const h = handlers();
    const onSetOwnerHold = vi.fn();
    const mine = trade.give.find((a) => a.kind === "player"), his = trade.get.find((a) => a.kind === "player");
    if (!mine || mine.kind !== "player" || !his || his.kind !== "player") return;
    card(h, { onSetOwnerHold, ownerHoldOf: () => null });
    expect(screen.queryByLabelText(new RegExp(`hold on ${mine.name}$`))).toBeNull();
    const select = screen.getByLabelText(new RegExp(`hold on ${his.name}$`)) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "now", "season", "draft", "never"]);
    fireEvent.change(select, { target: { value: "draft" } });
    expect(onSetOwnerHold).toHaveBeenCalledWith(trade.partnerRosterId, his.id, "draft");
  });

  it("says why an offer makes no sense from the card: the menu opens under it, and saving hands back the offer and the reasons", () => {
    // No menu where nothing would save the answer, and none once the offer is logged as sent.
    card(handlers());
    expect(screen.queryByRole("button", { name: "Makes no sense…" })).toBeNull();
    cleanup();
    const onNoSense = vi.fn();
    render(
      <BoardCard
        trade={trade} engine={engine} oppName="Sam" myRosterId={3} at={Date.UTC(2026, 11, 20)} teams={6}
        pickLabel={(a) => `${a.season} Rd ${a.round}`} stances={{}} sent={false} {...handlers()} onNoSense={onNoSense}
      />
    );
    const open = screen.getByRole("button", { name: "Makes no sense…" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(open);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Makes no sense for Sam")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Wrong timeline", { selector: "fieldset:first-of-type input" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and hide this offer" }));
    expect(onNoSense).toHaveBeenCalledWith(trade, [{ side: "me", code: "timeline" }]);
    // The menu closes; the board takes the card away.
    expect(screen.queryByRole("button", { name: "Save and hide this offer" })).toBeNull();
  });
});

// The price-timing fit these screens are tested on (a refit must not move a test): __tests__/fixtures/price-timing-fit.json,
// three seasons in which every future pick rose about 5% a half month from mid-August to early October.
vi.mock("@/lib/helpers/priceTiming/models/priceTiming.json", async () => ({ default: (await import("../../fixtures/price-timing-fit.json")).default }));

describe("price timing on the screens (stages 27 and 27b)", () => {
  const { engine, input, seller } = league();
  // Late August 2026: in the seasons behind the fit above, future picks went on to rise.
  const AUGUST = Date.UTC(2026, 7, 20), DECEMBER = Date.UTC(2026, 11, 20);
  const pick = engine.pick(input.picks.find((p) => p.season === 2027 && p.round === 1)!);
  const nameOf = (a: { kind: string; name?: string }) => (a.kind === "player" ? a.name ?? "" : "the 2027 1st");

  it("marks a pick coming in during a buy window as good timing, and the same pick going out as poor timing", () => {
    const { rerender } = render(<TimingChip asset={pick} side="get" at={AUGUST} teams={6} />);
    const chip = screen.getByText("Buy window");
    expect(chip.className).toContain("emerald");
    expect(chip.getAttribute("title")).toMatch(/In 3 of 3 seasons \(2024–2026\), next year's first-round picks rose against the market from here, \d+% on average by /);
    expect(chip.getAttribute("title")).not.toContain("early read");
    rerender(<TimingChip asset={pick} side="give" at={AUGUST} teams={6} />);
    expect(screen.getByText("Buy window").className).toContain("amber");
  });

  it("shows no chip and no line where no window is open", () => {
    const { container } = render(<><TimingChip asset={pick} side="get" at={DECEMBER} teams={6} /><TimingNotes gives={[pick]} gets={[]} at={DECEMBER} teams={6} nameOf={nameOf} /></>);
    expect(container.textContent).toBe("");
  });

  it("says in a line what the window is and in how many seasons it was seen", () => {
    render(<TimingNotes gives={[]} gets={[pick]} at={AUGUST} teams={6} nameOf={nameOf} />);
    expect(screen.getByText(/Good timing: you’d get the 2027 1st in a buy window\./)).toBeTruthy();
    expect(screen.getByText(/In 3 of 3 seasons \(2024–2026\), next year's first-round picks rose/)).toBeTruthy();
  });

  it("lists the coming year's pick windows on the Finder's strip, open ones first marked, with the seasons behind them", () => {
    render(<PriceWindows at={AUGUST} engine={engine} myPlayerIds={[]} teams={6} />);
    expect(screen.getByText(/Price windows \(\d+ open now\)/)).toBeTruthy();
    expect(screen.getByText("3 seasons")).toBeTruthy();
    expect(screen.queryByText("Early read")).toBeNull();
    expect(screen.getByText(/from daily prices in 2024–2026/)).toBeTruthy();
    expect(screen.getByText(/counts a pick’s move at 40% and a player’s at 30%/)).toBeTruthy();
    expect(screen.getByText("2027 1sts")).toBeTruthy();
    expect(screen.getAllByText(/open now, through /).length).toBeGreaterThan(0);
  });

  it("marks a fit on one season as an early read", () => {
    const flat = (): number[] => new Array(24).fill(0);
    const rise = (): number[] => flat().map((_, k) => (k >= 15 && k <= 17 ? 0.05 : 0));
    const groups = (fill: () => number[]) => ({ r1top: fill(), r1: fill(), r2: fill(), r3: fill() });
    const one: PriceTimingModel = {
      fitted: "2026-12-01", note: "test", seasons: [2026], horizon: 60, shrink: 0.5, minMove: 0.04,
      window: { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75 }, draftDay: 135,
      picks: { this: groups(flat), next: groups(rise), later: groups(rise) }, noData: [],
      players: { tiers: [500], phases: [0], phaseNames: ["All year"], lastStart: 365, youngAge: 23, oldAge: { QB: 31, RB: 27, WR: 28, TE: 29 }, drift: [{ mean: 0, se: 0.01, n: 50, kept: false }], cells: [] },
    };
    render(<><PriceWindows at={AUGUST} engine={engine} myPlayerIds={[]} teams={6} model={one} /><TimingChip asset={pick} side="get" at={AUGUST} teams={6} model={one} /></>);
    expect(screen.getByText("Early read")).toBeTruthy();
    expect(screen.getByText(/One season of prices, so the board counts these moves at 50%/)).toBeTruthy();
    expect(screen.getByText("Buy window").getAttribute("title")).toMatch(/^In 2026, next year's first-round picks rose \d+% against the market from here by .*An early read from one season of prices\.$/);
  });

  it("the card carries the timing part of what the trade is worth when a date is given", () => {
    const dated = buildTradeBoard({ ...seller, at: AUGUST, model: { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } } });
    const trade = [...dated.trades, ...dated.pool].find((t) => t.get.some((a) => a.kind === "pick") && Math.abs(t.gain.timing) >= 1);
    expect(trade).toBeDefined();
    render(
      <BoardCard
        trade={trade!} engine={seller.engine} oppName="Sam" myRosterId={3} at={AUGUST} teams={6}
        pickLabel={(a) => `${a.season} Rd ${a.round}`} stances={{}} sent={false}
        onSetStance={vi.fn()} onOpenPlayer={vi.fn()} onOpenRoster={vi.fn()} onOpenInCalculator={vi.fn()}
        onSent={vi.fn(async () => {})} onDiscard={vi.fn()} previewTradeSimulation={vi.fn(() => null)}
      />
    );
    expect(screen.getAllByText("Price timing").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Buy window").length).toBeGreaterThan(0);
  });
});

describe("StancePicker", () => {
  it("still shows a stance set where another list applied, so it can be changed", () => {
    render(<StancePicker entry={{ stance: "hold30", until: STANCE_NO_END }} options={["want", "avoid"]} onChange={() => {}} playerName="Old Mine" />);
    const select = screen.getByLabelText("Your stance on Old Mine") as HTMLSelectElement;
    expect(select.value).toBe("hold30");
    expect([...select.options].map((o) => o.value)).toEqual(["", "hold30", "want", "avoid"]);
  });
});

describe("useTradeBoard", () => {
  it("reads the board owner by owner and lands on the same board as one go", async () => {
    const { input } = league();
    const whole = buildTradeBoard(input);
    const { result, rerender } = renderHook(({ inp, key }: { inp: BoardInput | null; key: string }) => useTradeBoard(inp, key), { initialProps: { inp: input as BoardInput | null, key: "L1" } });
    expect(result.current.board).toBeNull();
    await waitFor(() => expect(result.current.board && !result.current.progress).toBeTruthy());
    expect(result.current.board!.trades.map((t) => t.key)).toEqual(whole.trades.map((t) => t.key));
    expect(result.current.ms).not.toBeNull();
    // Another league: the old board is gone at once, before the new one is read.
    rerender({ inp: input, key: "L2" });
    expect(result.current.board).toBeNull();
    await waitFor(() => expect(result.current.board).not.toBeNull());
    // Nothing to build: no board.
    rerender({ inp: null, key: "L2" });
    await waitFor(() => expect(result.current.board).toBeNull());
  });
});

describe("DeclineReasonTaps", () => {
  const attempt = (counter_details: string | null): TradeAttempt => ({
    id: "a1", user_id: "u1", league_id: "L1", partner_roster_id: 4, partner_name: "Sam",
    give_players: [{ player_id: "m1", name: "Mine One", position: "WR", value: 3000 }], give_picks: [{ key: "2027-2-3", label: "2027 Rd 2", value: 1200 }],
    receive_players: [{ player_id: "h1", name: "His One", position: "RB", value: 4000 }], receive_picks: [],
    source: "FINDER", initiated_by: "ME", status: "DECLINED", counter_details, attempted_at: "2026-11-20T00:00:00Z", resolved_at: "2026-11-22T00:00:00Z",
  });
  it("saves a tap per piece on the offer's own row", () => {
    const onSave = vi.fn();
    render(<DeclineReasonTaps attempt={attempt(null)} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Won’t sell His One" }));
    expect(parseDeclineReasons(onSave.mock.calls[0][0])).toEqual({ v: 1, wontSell: ["h1"], dontWant: [], price: false });
    fireEvent.click(screen.getByRole("button", { name: "Doesn’t want 2027 Rd 2" }));
    expect(parseDeclineReasons(onSave.mock.calls[1][0])).toEqual({ v: 1, wontSell: [], dontWant: ["pick:2027-2-3"], price: false });
    fireEvent.click(screen.getByRole("button", { name: "The price" }));
    expect(parseDeclineReasons(onSave.mock.calls[2][0])?.price).toBe(true);
  });
  it("shows what was tapped before, and a second tap takes it off", () => {
    const onSave = vi.fn();
    render(<DeclineReasonTaps attempt={attempt(encodeDeclineReasons({ v: 1, wontSell: ["h1"], dontWant: [], price: true }))} onSave={onSave} />);
    const wont = screen.getByRole("button", { name: "Won’t sell His One" });
    expect(wont.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Doesn’t want Mine One" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(wont);
    expect(parseDeclineReasons(onSave.mock.calls[0][0])).toEqual({ v: 1, wontSell: [], dontWant: [], price: true });
  });
});
