// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
  requireUser: vi.fn(),
}));

vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("@/lib/server/requireUser", () => ({ requireUser: h.requireUser }));

import { GET } from "@/app/api/scouting/play-by-play/route";

const req = (event: string) => new NextRequest(`http://localhost/api/scouting/play-by-play?event=${event}`, { headers: { Authorization: "Bearer t" } });
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

const SUMMARY = {
  header: { competitions: [{ competitors: [{ homeAway: "home", team: { abbreviation: "WMU" } }, { homeAway: "away", team: { abbreviation: "EMU" } }] }] },
  boxscore: { players: [{ team: { abbreviation: "WMU" }, statistics: [{ name: "rushing", keys: ["rushingAttempts"], athletes: [{ athlete: { id: "6", displayName: "Jalen Buckley", jersey: "6" }, stats: ["2"] }] }] }] },
};
const run = (id: string, down: number) => ({
  id, type: { text: "Rush" }, text: `(09:4${down}) Shotgun #6 J.Buckley rush left for 5 yards gain to the WMU43`,
  period: { number: 1 }, clock: { displayValue: "9:37" }, statYardage: 5,
  start: { down, distance: 10, downDistanceText: `${down} & 10 at WMU 38` },
  participants: [{ type: "rusher", athlete: { $ref: "http://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/2026/athletes/6?lang=en" } }],
});

beforeEach(() => {
  h.requireUser.mockResolvedValue({ user: { id: "u1" }, supabase: {} });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("GET /api/scouting/play-by-play", () => {
  it("needs a signed-in user, and reads nothing without one", async () => {
    h.requireUser.mockResolvedValue({ response: new Response("no", { status: 401 }) });
    expect((await GET(req("401866465"))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes an ESPN game id and nothing else", async () => {
    for (const bad of ["", "abc", "12345", "../../secret", "401866465%2F..", "4018664650000", "401866465&x=1"]) {
      expect((await GET(req(bad))).status, bad).toBe(bad === "401866465&x=1" ? 502 : 400);
    }
    // Only the number ever reached ESPN, and only ESPN was asked.
    expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
    for (const [url] of fetchMock.mock.calls) expect(String(url)).toMatch(/^https:\/\/(site\.api|sports\.core\.api)\.espn\.com\/[^?]*(\?event=401866465|401866465\/plays\?limit=400&page=1)$/);
  });

  it("answers the game's carries from ESPN's summary and its play list, page after page", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/summary?event=401866465")) return json(SUMMARY);
      if (String(url).includes("page=1")) return json({ items: [run("a", 1)], pageCount: 2 });
      if (String(url).includes("page=2")) return json({ items: [run("b", 2)], pageCount: 2 });
      return json({}, 404);
    });
    const res = await GET(req("401866465"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ eventId: "401866465", title: "EMU at WMU" });
    expect(body.athletes).toEqual([{ id: "6", name: "Jalen Buckley", jersey: "6", team: "WMU", boxCarries: 2 }]);
    expect(body.plays.map((p: { id: string; down: number; yards: number; clock: string }) => [p.id, p.down, p.yards, p.clock])).toEqual([["a", 1, 5, "9:41"], ["b", 2, 5, "9:42"]]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) expect(init.cache).toBe("no-store");
  });

  it("answers 502 when ESPN fails or has no plays for the game", async () => {
    fetchMock.mockResolvedValue(json({}, 500));
    const failed = await GET(req("401866465"));
    expect(failed.status).toBe(502);
    expect((await failed.json()).error).toMatch(/ESPN answered 500/);

    fetchMock.mockImplementation(async (url: string) => (String(url).includes("/summary") ? json(SUMMARY) : json({ items: [], pageCount: 1 })));
    const empty = await GET(req("401866465"));
    expect(empty.status).toBe(502);
    expect((await empty.json()).error).toMatch(/no play-by-play/);
  });

  it("is rate limited", async () => {
    h.checkRateLimit.mockResolvedValueOnce({ allowed: false, response: new Response("slow down", { status: 429 }) } as never);
    expect((await GET(req("401866465"))).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/scouting/play-by-play?for=qb", () => {
  const QB_SUMMARY = {
    header: SUMMARY.header,
    boxscore: { players: [{ team: { abbreviation: "WMU" }, statistics: [{ name: "passing", keys: ["completions/passingAttempts"], athletes: [{ athlete: { id: "12", displayName: "Broc Lowry", firstName: "Broc", lastName: "Lowry", jersey: "12" }, stats: ["1/1"] }] }] }] },
  };
  const ref = (kind: string, id: string) => ({ $ref: `http://sports.core.api.espn.pvt/v2/sports/football/leagues/college-football/seasons/2026/${kind}/${id}?lang=en` });
  const pass = {
    id: "t", type: { text: "Pass Reception" }, text: "(09:41) Shotgun #12 B.Lowry pass complete short left to #6 J.Buckley caught at WMU40, for 9 yards to the WMU47",
    team: ref("teams", "2711"), period: { number: 1 }, clock: { displayValue: "9:37" }, statYardage: 9,
    start: { team: ref("teams", "2711"), down: 1, distance: 10, yardsToEndzone: 62, downDistanceText: "1st & 10 at WMU 38" },
    end: { yardsToEndzone: 53 },
    participants: [{ type: "passer", athlete: ref("athletes", "12") }, { type: "receiver", athlete: ref("athletes", "6") }, { type: "receiver", athlete: ref("athletes", "bad/../x") }],
  };

  it("answers the quarterback's plays, with each receiver's position from ESPN's listing for him", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/summary?event=401866465")) return json(QB_SUMMARY);
      if (String(url).includes("/plays?")) return json({ items: [pass], pageCount: 1 });
      if (String(url).endsWith("/seasons/2026/athletes/6")) return json({ displayName: "Jalen Buckley", position: { abbreviation: "RB" } });
      return json({}, 404);
    });
    const res = await GET(new NextRequest("http://localhost/api/scouting/play-by-play?event=401866465&for=qb", { headers: { Authorization: "Bearer t" } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.athletes).toEqual([{ id: "12", name: "Broc Lowry", jersey: "12", team: "WMU", boxAttempts: 1 }]);
    expect(body.plays).toHaveLength(1);
    expect(body.plays[0]).toMatchObject({ kind: "throw", athleteId: "12", completion: "caught", side: "left", targetName: "Jalen Buckley", targetPos: "rb", yards: 9 });
    // Summary, play list, and the one receiver: only ESPN, and only a numeric athlete id in the address.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [url] of fetchMock.mock.calls) expect(String(url)).toMatch(/^https:\/\/(site\.api|sports\.core\.api)\.espn\.com\//);
  });

  it("still answers when a receiver's listing can't be read: he is named, without a position", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/summary?event=401866465")) return json(QB_SUMMARY);
      if (String(url).includes("/plays?")) return json({ items: [pass], pageCount: 1 });
      return json({}, 500);
    });
    const res = await GET(new NextRequest("http://localhost/api/scouting/play-by-play?event=401866465&for=qb", { headers: { Authorization: "Bearer t" } }));
    expect(res.status).toBe(200);
    expect((await res.json()).plays[0]).toMatchObject({ targetName: "J.Buckley", targetPos: null });
  });
});
