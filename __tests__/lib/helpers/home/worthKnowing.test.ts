import { describe, it, expect } from "vitest";
import { alertKindLabel, isWorthAlert, standingChange, worthKnowing, type WorthInput } from "@/lib/helpers/home/worthKnowing";
import type { AlertsCenterItem } from "@/lib/types";

const NOW = Date.parse("2026-12-03T20:00:00Z");
const HOUR = 3_600_000;

function alert(id: string, over: Partial<AlertsCenterItem> = {}): AlertsCenterItem {
  return { id, category: "status", source: "internal", severity: "medium", title: id, detail: "", actionable: true, timestamp: NOW - HOUR, ...over };
}

const names: Record<string, string> = { "12545": "Tyler Shough", "11562": "Spencer Rattler", "9": "LeQuint Allen", "5": "Kyle Monangai" };
const base = (alerts: AlertsCenterItem[], over: Partial<WorthInput> = {}): WorthInput => ({
  alerts,
  shareCount: (id) => ({ "12545": 5, "11562": 2, "5": 4 } as Record<string, number>)[id] ?? 0,
  freeIn: () => true,
  leagueName: (id) => (id === "L1" ? "Pick Hoarders" : "Iron Bank"),
  playerName: (id) => names[id] ?? null,
  now: NOW,
  ...over,
});

describe("worthKnowing (site revamp R13)", () => {
  it("a starter injury says who goes out, who moves up, and where the user has each", () => {
    const [item] = worthKnowing(base([alert("opp-12545-11562", {
      playerId: "11562", title: "Spencer Rattler opportunity", payload: { injuredPlayerId: "12545", injuredName: "Tyler Shough", triggerStatus: "Inactive" },
    })]));
    expect(item.kind).toBe("injury");
    expect(item.title).toBe("Tyler Shough is inactive. Spencer Rattler moves up.");
    expect(item.detail).toBe("You have Spencer Rattler in 2 leagues and Tyler Shough in 5 leagues");
  });

  it("a free agent is one line across leagues, counting only leagues he is still free in", () => {
    const alerts = [
      alert("top250-drop-9-L1-t1", { playerId: "9", leagueId: "L1", timestamp: NOW - 2 * HOUR }),
      alert("top250-drop-9-L2-t2", { playerId: "9", leagueId: "L2", timestamp: NOW - HOUR }),
      alert("top250-drop-9-L3-t3", { playerId: "9", leagueId: "L3", timestamp: NOW - HOUR }),
    ];
    const items = worthKnowing(base(alerts, { freeIn: (_p, league) => league !== "L3" }));
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("LeQuint Allen is a free agent in 2 of your leagues");
    expect(items[0].alertIds).toHaveLength(3);
    expect(items[0].at).toBe(NOW - HOUR);
  });

  it("a free agent picked up everywhere drops off; one free in one league names it", () => {
    const alerts = [alert("top250-drop-9-L1-t1", { playerId: "9", leagueId: "L1" })];
    expect(worthKnowing(base(alerts, { freeIn: () => false }))).toEqual([]);
    expect(worthKnowing(base(alerts))[0].title).toBe("LeQuint Allen is a free agent in Pick Hoarders");
    // Rosters not loaded yet: shown.
    expect(worthKnowing(base(alerts, { freeIn: () => null }))).toHaveLength(1);
  });

  it("a depth chart move says where the user has him; a move up that the injury line covers is left out", () => {
    const items = worthKnowing(base([
      alert("depth-5-CHI-1-2026-12-03", { playerId: "5", title: "Kyle Monangai moved up to RB1 on CHI", payload: { direction: "up" } }),
      alert("depth-11562-NO-1-2026-12-03", { playerId: "11562", title: "Spencer Rattler moved up to QB1 on NO", payload: { direction: "up" } }),
      alert("opp-12545-11562", { playerId: "11562", payload: { injuredPlayerId: "12545" } }),
    ]));
    expect(items.map((i) => i.kind).sort()).toEqual(["injury", "standing"]);
    expect(items.find((i) => i.kind === "standing")!.detail).toBe("You have him in 4 leagues");
  });

  it("leaves out other alerts, dismissed ones and anything over a week old, newest first", () => {
    const items = worthKnowing(base([
      alert("market-move-9"),
      alert("depth-5-a", { playerId: "5", dismissed: true }),
      alert("depth-5-b", { playerId: "5", timestamp: NOW - 8 * 24 * HOUR }),
      alert("depth-5-c", { playerId: "5", timestamp: NOW - 3 * HOUR }),
      alert("depth-5-d", { playerId: "5", timestamp: NOW - HOUR }),
    ]));
    expect(items.map((i) => i.id)).toEqual(["depth-5-d", "depth-5-c"]);
  });
});

describe("standingChange", () => {
  const at = (depth: number | null, over = {}) => ({ team: "CHI", position: "RB", depth, injury: null, status: "Active", ...over });
  it("a new starter moves up to RB1", () => {
    expect(standingChange("Kyle Monangai", at(2), at(1))).toEqual({
      direction: "up", title: "Kyle Monangai moved up to RB1 on CHI", detail: "Sleeper's depth chart: RB2 to RB1",
    });
  });
  it("a healthy starter who loses the job drops", () => {
    expect(standingChange("D'Andre Swift", at(1), at(2))?.title).toBe("D'Andre Swift dropped to RB2 on CHI");
  });
  it("an injured starter sliding down is the injury alert's, not this one's", () => {
    expect(standingChange("D'Andre Swift", at(1), at(3, { injury: "Out" }))).toBeNull();
    expect(standingChange("D'Andre Swift", at(1), at(3, { status: "Injured Reserve" }))).toBeNull();
  });
  it("moves behind the starter, team changes and players off the chart are nothing", () => {
    expect(standingChange("x", at(2), at(3))).toBeNull();
    expect(standingChange("x", at(2), at(1, { team: "GB" }))).toBeNull();
    expect(standingChange("x", at(null), at(1))).toBeNull();
    expect(standingChange("x", undefined, at(1))).toBeNull();
    expect(standingChange("x", at(2, { position: "K" }), at(1, { position: "K" }))).toBeNull();
  });
  it("a wide receiver's 1 means a starting WR (Sleeper orders the left, right and slot spots)", () => {
    const wr = (d: number) => at(d, { position: "WR", team: "CAR" });
    expect(standingChange("Jalen Coker", wr(2), wr(1))?.title).toBe("Jalen Coker is now a starting WR on CAR");
    expect(standingChange("Jalen Coker", wr(1), wr(2))?.title).toBe("Jalen Coker is no longer a starting WR on CAR");
  });
});

describe("the bell's labels", () => {
  it("names each kind of alert from its id", () => {
    expect(alertKindLabel("opp-1-2")).toBe("Starter injury");
    expect(alertKindLabel("top250-drop-1-L-t")).toBe("Free agent");
    expect(alertKindLabel("depth-1-CHI-1-2026-12-03")).toBe("Roster standing");
    expect(alertKindLabel("price-window-player-1-sell-x")).toBe("Price window");
    expect(alertKindLabel("whatever")).toBe("Alert");
    expect(isWorthAlert("depth-1")).toBe(true);
    expect(isWorthAlert("market-move-1")).toBe(false);
  });
});
