// @vitest-environment jsdom
// "Makes no sense" on a Finder offer (2026-12-04): the user's list of reasons, an answer's shape, the offer as it
// stood, the menu on the card, the save that never drops an answer, and the stance a losing-his-job answer sets (Avoid).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";

const db = vi.hoisted(() => ({ error: null as null | { message: string }, saved: [] as Array<Record<string, unknown>>, calls: 0 }));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: (table: string) => ({
      upsert: (rows: Array<Record<string, unknown>>, opts: { onConflict: string }) => {
        db.calls++;
        expect(table).toBe("finder_feedback");
        expect(opts.onConflict).toBe("id");
        if (!db.error) for (const r of rows) if (!db.saved.some((s) => s.id === r.id)) db.saved.push(r);
        return Promise.resolve({ error: db.error });
      },
    }),
  },
}));

import {
  answerReady, answerText, cleanAnswers, jobRiskPlayers, playersOfPieces, reasonId, reasonOf, snapshotOfOffer, snapshotOfTrade,
  NO_SENSE_DAYS, NO_SENSE_REASONS, NO_SENSE_SIDES, type FeedbackEntry, type FeedbackSnapshot, type NoSenseAnswer,
} from "@/lib/helpers/generator/noSense";
import {
  activeStance, keptPlayers, normalizeStances, stanceKind, stanceOfKind, stanceShift, stanceUntil, MY_STANCES, STANCE_LABEL, STANCE_SHIFT, THEIR_STANCES,
  type PlayerStances,
} from "@/lib/helpers/generator/stances";
import { GENERATOR_MODEL, type BoardTrade } from "@/lib/helpers/generator/tradeBoard";
import type { AllLeagueOffer } from "@/lib/helpers/generator/allLeagues";
import type { EngineAsset } from "@/lib/helpers/valueEngine/engine";
import NoSensePanel from "@/components/tradeHub/NoSensePanel";
import { feedbackRow, useFinderFeedback, FEEDBACK_QUEUE_KEY, FEEDBACK_QUEUE_MAX } from "@/hooks/useFinderFeedback";

const snapshot: FeedbackSnapshot = {
  v: 1, from: "all", model: "x", season: 2026, leagueName: "Home", partnerName: "Sam", me: null, him: null, give: [], get: [],
  chance: 0.1, edge: 0, shape: "1 for 1", purpose: "later", longShot: false, gain: 500, theirs: 300,
};
const entry = (answers: NoSenseAnswer[], key = "k1"): FeedbackEntry => ({ leagueId: "L1", partnerRosterId: 4, key, answers, offer: snapshot });

beforeEach(() => { db.error = null; db.saved = []; db.calls = 0; localStorage.clear(); });
afterEach(cleanup);

describe("the reasons", () => {
  it("are the user's list: each once, on one of the three sides, the per-position and per-player ones naming theirs", () => {
    const ids = NO_SENSE_REASONS.map(reasonId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of NO_SENSE_REASONS) expect(NO_SENSE_SIDES).toContain(r.side);
    const of = (side: string) => NO_SENSE_REASONS.filter((r) => r.side === side).map((r) => r.code);
    expect(of("me")).toEqual(["overpay", "pushPicks", "pushWeak", "noRoom", "farPicks", "sfOneQb", "tooManyQbs", "oldWontStart", "ownHisFirst", "injuredContending", "rebuildGivingPicks", "dontNeed", "fitsTimeline", "timeline"]);
    expect(of("them")).toEqual(["overpay", "pushPicks", "pushWeak", "farPicks", "sfOneQb", "tankSecondContractRb", "tooManyQbs", "dontNeed", "timeline"]);
    expect(of("overall")).toEqual(["duesBadLeague", "losingJob"]);
    const pick = (side: "me" | "them" | "overall", code: string) => reasonOf({ side, code })!.pick;
    expect(pick("me", "pushWeak")).toEqual({ kind: "pos" });
    expect(pick("them", "dontNeed")).toEqual({ kind: "pos" });
    // A player he would get is old or hurt; a player he would give fits his timeline; either can be losing his job.
    expect(pick("me", "oldWontStart")).toEqual({ kind: "player", from: "get" });
    expect(pick("me", "injuredContending")).toEqual({ kind: "player", from: "get" });
    expect(pick("me", "fitsTimeline")).toEqual({ kind: "player", from: "give" });
    expect(pick("overall", "losingJob")).toEqual({ kind: "player", from: "any" });
    expect(reasonOf({ side: "them", code: "noRoom" })).toBeNull();
  });

  it("take an answer only when it names what the reason asks for, and keep each reason once", () => {
    expect(answerReady({ side: "me", code: "overpay" })).toBe(true);
    expect(answerReady({ side: "me", code: "pushWeak" })).toBe(false);
    expect(answerReady({ side: "me", code: "pushWeak", pos: ["QB"] })).toBe(true);
    expect(answerReady({ side: "overall", code: "losingJob", players: [] })).toBe(false);
    expect(answerReady({ side: "me", code: "nope" })).toBe(false);
    expect(cleanAnswers([
      { side: "me", code: "overpay", pos: ["QB"], players: ["p1"] },
      { side: "me", code: "pushWeak", pos: ["TE", "QB", "TE"] },
      { side: "me", code: "pushWeak", pos: ["RB"] },
      { side: "them", code: "dontNeed" },
      { side: "overall", code: "losingJob", players: ["p9", "p9"] },
      { side: "me", code: "made up" },
    ])).toEqual([
      { side: "me", code: "overpay" },
      { side: "me", code: "pushWeak", pos: ["RB"] },
      { side: "overall", code: "losingJob", players: ["p9"] },
    ]);
    // Positions come back in the list's order.
    expect(cleanAnswers([{ side: "me", code: "dontNeed", pos: ["TE", "QB"] }])[0].pos).toEqual(["QB", "TE"]);
  });

  it("name the players close to losing their job, and read as a line", () => {
    const answers: NoSenseAnswer[] = [{ side: "overall", code: "losingJob", players: ["p1", "p2"] }, { side: "me", code: "fitsTimeline", players: ["p3"] }];
    expect(jobRiskPlayers(answers)).toEqual(["p1", "p2"]);
    expect(jobRiskPlayers([{ side: "me", code: "timeline" }])).toEqual([]);
    expect(answerText({ side: "me", code: "pushWeak", pos: ["QB", "RB"] })).toBe("For me: I’m pushing and this leaves me weak at… QB, RB");
    expect(answerText(answers[0], (id) => ({ p1: "Al", p2: "Bo" })[id] ?? id)).toBe("Overall: He’s close to losing his job Al, Bo");
    expect(answerText({ side: "them", code: "timeline" })).toBe("For them: Wrong timeline");
    expect(NO_SENSE_DAYS).toBeGreaterThan(14);
  });
});

describe("the offer as it stood", () => {
  const offer: AllLeagueOffer = {
    leagueId: "L1", leagueName: "Home", key: "k", partnerRosterId: 4, partnerName: "Sam",
    give: [{ kind: "player", id: "p1", name: "Al Vet", pos: "WR", age: 28, market: 3400 }],
    get: [{ kind: "pick", key: "2029-1-4", label: "2029 Rd 1", market: 2300 }, { kind: "player", id: "p2", name: "Bo Kid", pos: "RB", age: 23, market: 1800 }],
    chance: 0.15, gain: 2400, theirs: 380, score: 54, purpose: "later", shape: "1 for 2", longShot: false, edge: 0.06, timing: 0,
    prediction: { v: "x", p: 0.15, lo: 0.1, hi: 0.2, x: {} as never, deals: 1, qbs: 2 },
    partner: { label: "Fringe" } as AllLeagueOffer["partner"], mine: [-2.4, -1.1, 1.7],
  };

  it("keeps an All leagues row in short, with the user's direction from the league's kept board", () => {
    const snap = snapshotOfOffer(offer, { direction: { label: "Rising", lane: "build", targetYear: 2027 } }, 2026);
    expect(snap).toMatchObject({
      v: 1, from: "all", model: GENERATOR_MODEL.fitted, season: 2026, leagueName: "Home", partnerName: "Sam",
      me: { label: "Rising", lane: "build", targetYear: 2027 }, him: { label: "Fringe" },
      chance: 0.15, gain: 2400, theirs: 380, edge: 0.06, shape: "1 for 2", purpose: "later", lineup: [-2.4, -1.1, 1.7],
    });
    expect(snap.give).toEqual([{ kind: "player", id: "p1", name: "Al Vet", market: 3400, pos: "WR", age: 28 }]);
    expect(snap.get[0]).toEqual({ kind: "pick", id: "2029-1-4", name: "2029 Rd 1", market: 2300, season: 2029, round: 1 });
    expect(snap.parts).toBeUndefined();
    expect(snapshotOfOffer(offer, null, null).me).toBeNull();
    expect(playersOfPieces(snap.get)).toEqual([{ id: "p2", name: "Bo Kid", pos: "RB" }]);
  });

  it("keeps a league board's offer in full: both directions and every part of what it was worth", () => {
    const player = { kind: "player", id: "p1", name: "Al Vet", pos: "WR", age: 28, yearsExp: 6, tier: 1, market: 3400.4 } as unknown as EngineAsset;
    const pick = { kind: "pick", key: "2029-1-4", season: 2029, round: 1, rosterId: 4, market: 2300 } as unknown as EngineAsset;
    const gain = { total: 2367.2, seasons: [-447, -369, 390], lineup: -426, later: 4166, resale: 113, fit: -1486, dropCost: 0, stance: 0, timing: 12, cornerstone: 0, slot: 0, dues: 0, window: 800 };
    const trade = {
      key: "k", partnerRosterId: 4, give: [player], get: [pick], chance: 0.15432, gain, theirs: { ...gain, total: 379, lineup: 2082, later: -3088, fit: 1498, resale: -113 },
      shape: "1 for 1", purpose: "later", longShot: false,
      read: {
        a: { direction: { label: "Rising", lane: "build", targetYear: 2027, targetOpen: false, tank: false, override: { autoLane: "sell", until: null } }, market: { edge: 0.06213 }, lineup: { years: [-2.44, -1.06, 1.71] } },
        b: { direction: { label: "Fringe", likely: "buyer", tanking: false } },
      },
    } as unknown as BoardTrade;
    const snap = snapshotOfTrade(trade, { season: 2026, leagueName: "Home", partnerName: "Sam", myRosterId: 3, pickLabel: (a, holder) => `${a.season} Rd ${a.round} of ${holder}` });
    expect(snap).toMatchObject({
      from: "league", season: 2026, chance: 0.1543, edge: 0.0621, gain: 2367, theirs: 379, lineup: [-2.4, -1.1, 1.7],
      me: { label: "Rising", lane: "build", targetYear: 2027, targetOpen: false, tank: false, byHand: true },
      him: { label: "Fringe", likely: "buyer", tanking: false },
      parts: { now: -447, next: -369, after: 390, later: 4166, resale: 113, fit: -1486, timing: 12, window: 800, dues: 0 },
      theirParts: { lineup: 2082, later: -3088, resale: -113, fit: 1498 },
    });
    expect(snap.give[0]).toEqual({ kind: "player", id: "p1", name: "Al Vet", market: 3400, pos: "WR", age: 28, yearsExp: 6, tier: 1, trend: null });
    expect(snap.get[0]).toEqual({ kind: "pick", id: "2029-1-4", name: "2029 Rd 1 of 4", market: 2300, season: 2029, round: 1, slot: null });
  });
});

describe("the menu on the card", () => {
  const give = [{ id: "g1", name: "Gabe Give", pos: "WR" }];
  const get = [{ id: "r1", name: "Ray Get", pos: "QB" }, { id: "r2", name: "Rob Get", pos: "RB" }];
  const open = (props: Partial<Parameters<typeof NoSensePanel>[0]> = {}) => {
    const onSave = vi.fn(), onCancel = vi.fn();
    render(<NoSensePanel give={give} get={get} partnerName="Sam" onSave={onSave} onCancel={onCancel} {...props} />);
    return { onSave, onCancel, save: () => screen.getByRole("button", { name: "Save and hide this offer" }) as HTMLButtonElement };
  };

  it("takes more than one reason, asks a position reason for its position, and saves what was picked", () => {
    const { onSave, save } = open();
    expect(screen.getByText("Makes no sense for Sam")).toBeTruthy();
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Giving up way too much"));
    expect(save().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("I’m pushing and this leaves me weak at…"));
    // The position isn't named yet.
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("Name the position or the player");
    fireEvent.click(screen.getByRole("button", { name: "QB" }));
    fireEvent.click(screen.getByRole("button", { name: "TE" }));
    fireEvent.click(screen.getByLabelText("They’re tanking: they don’t want second-contract running backs"));
    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledWith([
      { side: "me", code: "overpay" },
      { side: "me", code: "pushWeak", pos: ["QB", "TE"] },
      { side: "them", code: "tankSecondContractRb" },
    ]);
  });

  it("offers a player reason the right players, names the only one itself, and unpicks a reason on a second tap", () => {
    const { onSave, save } = open();
    // The one player the user would give is named at once.
    fireEvent.click(screen.getByLabelText("He fits my timeline: why would I trade him?"));
    expect(screen.getByRole("button", { name: "Gabe Give · WR" }).getAttribute("aria-pressed")).toBe("true");
    // Two he would get: one has to be picked. Either side's players can be losing a job.
    fireEvent.click(screen.getByLabelText("He’s old and won’t start for my team"));
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Rob Get · RB" })[0]);
    fireEvent.click(screen.getByLabelText("He’s close to losing his job"));
    const losing = screen.getByRole("group", { name: "He’s close to losing his job which player" });
    expect(losing.querySelectorAll("button")).toHaveLength(3);
    fireEvent.click(screen.getByLabelText("He’s close to losing his job"));
    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledWith([
      { side: "me", code: "oldWontStart", players: ["r2"] },
      { side: "me", code: "fitsTimeline", players: ["g1"] },
    ]);
  });

  it("leaves out a reason about a player the offer doesn't have, and cancels without saving", () => {
    const { onSave, onCancel } = open({ get: [], give: [] });
    expect(screen.queryByLabelText("He’s old and won’t start for my team")).toBeNull();
    expect(screen.queryByLabelText("He fits my timeline: why would I trade him?")).toBeNull();
    expect(screen.queryByLabelText("He’s close to losing his job")).toBeNull();
    expect(screen.getByLabelText("Wrong timeline", { selector: "fieldset:first-of-type input" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("saving an answer", () => {
  const queue = () => JSON.parse(localStorage.getItem(FEEDBACK_QUEUE_KEY) ?? "[]") as Array<{ id: string; offer_key: string }>;

  it("is a row with the reasons cleaned, or nothing when none is worth saving", () => {
    const row = feedbackRow(entry([{ side: "me", code: "overpay" }, { side: "me", code: "pushWeak" }]), "id-1", Date.parse("2026-12-04T12:00:00Z"))!;
    expect(row).toEqual({
      id: "id-1", league_id: "L1", partner_roster_id: 4, offer_key: "k1", reasons: [{ side: "me", code: "overpay" }], offer: snapshot, created_at: "2026-12-04T12:00:00.000Z",
    });
    expect(feedbackRow(entry([{ side: "me", code: "pushWeak" }]), "id-2")).toBeNull();
  });

  it("sends it under the account and takes it off the device once the server has it", async () => {
    const { result } = renderHook(() => useFinderFeedback("u1"));
    act(() => result.current.save(entry([{ side: "me", code: "timeline" }])));
    await waitFor(() => expect(db.saved).toHaveLength(1));
    expect(db.saved[0]).toMatchObject({ user_id: "u1", league_id: "L1", partner_roster_id: 4, offer_key: "k1", reasons: [{ side: "me", code: "timeline" }] });
    await waitFor(() => expect(result.current.waiting).toBe(0));
    expect(result.current.stuck).toBe(false);
    expect(queue()).toHaveLength(0);
  });

  it("keeps every answer on the device while the save fails, and sends them all the next time the screen opens", async () => {
    db.error = { message: "relation \"public.finder_feedback\" does not exist" };
    const first = renderHook(() => useFinderFeedback("u1"));
    act(() => first.result.current.save(entry([{ side: "me", code: "timeline" }], "k1")));
    await waitFor(() => expect(first.result.current.stuck).toBe(true));
    act(() => first.result.current.save(entry([{ side: "them", code: "overpay" }], "k2")));
    await waitFor(() => expect(first.result.current.waiting).toBe(2));
    expect(db.saved).toHaveLength(0);
    expect(queue().map((r) => r.offer_key)).toEqual(["k1", "k2"]);
    first.unmount();
    // The table is there now.
    db.error = null;
    const next = renderHook(() => useFinderFeedback("u1"));
    await waitFor(() => expect(db.saved).toHaveLength(2));
    await waitFor(() => expect(next.result.current.waiting).toBe(0));
    expect(next.result.current.stuck).toBe(false);
    expect(queue()).toHaveLength(0);
  });

  it("holds an answer with nobody signed in, and never keeps more than the cap", () => {
    const { result } = renderHook(() => useFinderFeedback(null));
    act(() => result.current.save(entry([{ side: "me", code: "timeline" }])));
    expect(db.calls).toBe(0);
    expect(result.current.waiting).toBe(1);
    expect(FEEDBACK_QUEUE_MAX).toBeGreaterThanOrEqual(1000);
  });
});

describe("the losing-his-job answer and the merged stances (2026-12-05)", () => {
  const NOW = Date.parse("2026-12-04T12:00:00Z");

  it("reads the retired stances as the ones they merged into: Keep as Want, Selling and Job at risk as Avoid", () => {
    expect(stanceOfKind("STANCE_KEEP")).toBe("want");
    expect(stanceOfKind("STANCE_SELLING")).toBe("avoid");
    expect(stanceOfKind("STANCE_RISK")).toBe("avoid");
    expect(stanceOfKind(stanceKind("avoid"))).toBe("avoid");
    const old = { p1: { stance: "risk", until: "2027-02-15T00:00:00.000Z" }, p2: { stance: "keep", until: "2099-12-31T00:00:00.000Z" }, p3: { stance: "bogus", until: "2099-12-31T00:00:00.000Z" } };
    expect(normalizeStances(old)).toEqual({ p1: { stance: "avoid", until: "2027-02-15T00:00:00.000Z" }, p2: { stance: "want", until: "2099-12-31T00:00:00.000Z" } });
    expect(normalizeStances(null)).toEqual({});
  });

  it("offers Want, Avoid and Lower than market everywhere, the holds on the user's own, and nothing retired", () => {
    expect(THEIR_STANCES).toEqual(["want", "avoid", "low"]);
    expect(MY_STANCES).toEqual(["hold30", "holdseason", "holddraft", "holdnext", "want", "avoid", "low"]);
    expect(STANCE_LABEL.avoid).toBe("Avoid");
    expect(STANCE_SHIFT.want).toBe(1.15);
    expect(STANCE_SHIFT.low).toBe(0.85);
    expect(STANCE_SHIFT.avoid).toBe(0.7);
  });

  it("prices Avoid at 30% under wherever he is, and offers him from the user's roster (only Want and the holds aren't)", () => {
    const stances: PlayerStances = { p1: { stance: "avoid", until: stanceUntil("avoid", NOW) }, p2: { stance: "want", until: "2099-12-31T00:00:00.000Z" }, p3: { stance: "avoid", until: "2026-12-01T00:00:00.000Z" } };
    const shift = stanceShift(stances, new Set(["p2"]), NOW)!;
    const asset = (id: string) => ({ kind: "player", id }) as unknown as EngineAsset;
    expect(shift(asset("p1"))).toBe(0.7);
    expect([...keptPlayers(stances, NOW)]).toEqual(["p2"]);
    expect(keptPlayers(null).size).toBe(0);
    expect(activeStance(stances, "p3", NOW)).toBeNull();
  });
});
