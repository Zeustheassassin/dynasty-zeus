// Tests for the Sunday lineup-holes push cron (stage W9 of the 2026-12-12 competitor sweep). The read of every
// league's holes (lib/server/lineupHoles.ts) is mocked here: its own tests run it on a fake Sleeper. What this file
// holds the route to: nobody subscribed = no Sleeper read; the To-Do kind switched off = no read and no push; the
// tanking set and the week's Out calls handed to the read; a hole pushed once (push_sent); a skipped league never
// pushed; and `?dry=1` sends nothing and writes nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const SECRET = "lineup-holes-secret";

const m = vi.hoisted(() => ({
  loadWeek: vi.fn(),
  accountHoles: vi.fn(),
  sendPush: vi.fn(async () => ({ sent: 1, gone: 0, failed: 0 })),
  getVapidKeys: vi.fn(async () => ({ publicKey: "pub", privateKey: "priv" })),
  getFcValues: vi.fn(async () => ({ data: [{ player: { sleeperId: "p1", position: "RB" }, value: 5000 }], source: "cache", fetchedAt: "" })),
}));
vi.mock("@/lib/server/lineupHoles", () => ({ loadLineupHolesWeek: m.loadWeek, accountLineupHoles: m.accountHoles }));
vi.mock("@/lib/server/webPush", () => ({ sendPush: m.sendPush, getVapidKeys: m.getVapidKeys }));
vi.mock("@/lib/server/fcValues", () => ({ getFcValues: m.getFcValues }));
vi.mock("@/lib/server/simRun", () => ({ makePacedFetch: () => ({ paced: vi.fn(), calls: () => 0 }) }));

interface Db {
  subs: unknown[];
  links: unknown[];
  settings: unknown[];
  overrides: unknown[];
  /** Refs push_sent already holds. */
  sent: Set<string>;
  upserts: unknown[][];
  sentReads: number;
}
let db: Db;

function chain(result: () => { data: unknown; error: unknown }) {
  const q = {
    eq: () => q, in: () => q, select: () => q,
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
  };
  return q;
}
vi.mock("@/lib/supabaseAdmin", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => {
        if (table === "push_subscriptions") return chain(() => ({ data: db.subs, error: null }));
        if (table === "user_sleeper_links") return chain(() => ({ data: db.links, error: null }));
        if (table === "user_settings") return chain(() => ({ data: db.settings, error: null }));
        if (table === "lineup_availability_overrides") return chain(() => ({ data: db.overrides, error: null }));
        if (table === "push_sent") { db.sentReads++; return chain(() => ({ data: [...db.sent].map((ref) => ({ ref })), error: null })); }
        throw new Error(`unexpected read of ${table}`);
      },
      upsert: (rows: { ref: string }[]) => {
        if (table !== "push_sent") throw new Error(`unexpected write to ${table}`);
        db.upserts.push(rows);
        const inserted = rows.filter((r) => !db.sent.has(r.ref));
        for (const r of inserted) db.sent.add(r.ref);
        return { select: () => Promise.resolve({ data: inserted.map((r) => ({ ref: r.ref })), error: null }) };
      },
    }),
  }),
}));

const WEEK = { season: "2026", week: 14, injuriesFresh: true };
const hole = (leagueId: string, skip: string | null = null) => ({
  leagueId, leagueName: `League ${leagueId}`, skip,
  emptySlots: [{ slot: "RB", playerId: "p1", reason: "out" }],
  refs: [`${leagueId}:2026:14:RB:p1:0`],
  push: { title: `Lineup hole · League ${leagueId}`, body: "…", url: "/", tag: `lineup-hole-${leagueId}` },
});

async function run(query = "") {
  vi.resetModules();
  const { GET } = await import("@/app/api/cron/lineup-holes/route");
  const { NextRequest } = await import("next/server");
  const res = await GET(new NextRequest(`http://localhost/api/cron/lineup-holes${query}`, { headers: { authorization: `Bearer ${SECRET}` } }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = SECRET;
  db = {
    subs: [{ id: "s1", user_id: "u1", endpoint: "e", p256dh: "k", auth: "a", failures: 0 }],
    links: [{ user_id: "u1", sleeper_user_id: "111" }],
    settings: [{ user_id: "u1", settings: { todoTanking: { leagues: ["202"], at: "2026-12-12T00:00:00.000Z" } } }],
    overrides: [{ player_id: "p9", availability: "OUT" }],
    sent: new Set(), upserts: [], sentReads: 0,
  };
  m.loadWeek.mockResolvedValue({ ok: true, week: WEEK });
  m.accountHoles.mockResolvedValue({ leagues: [hole("A"), hole("202", "tanking"), { ...hole("N"), emptySlots: [], refs: [], push: null }], unread: 0, listFailed: false });
});
afterEach(() => { delete process.env.CRON_SECRET; });

describe("GET /api/cron/lineup-holes", () => {
  it("refuses a request without the cron secret", async () => {
    vi.resetModules();
    const { GET } = await import("@/app/api/cron/lineup-holes/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://localhost/api/cron/lineup-holes"));
    expect(res.status).toBe(401);
    expect(m.loadWeek).not.toHaveBeenCalled();
  });

  it("reads nothing from Sleeper when no device has alerts on", async () => {
    db.subs = [];
    const { body } = await run();
    expect(body.accounts).toBe(0);
    expect(m.loadWeek).not.toHaveBeenCalled();
  });

  it("stops outside the regular season", async () => {
    m.loadWeek.mockResolvedValue({ ok: false, why: "not the regular season" });
    const { body } = await run();
    expect(body.note).toBe("not the regular season");
    expect(m.accountHoles).not.toHaveBeenCalled();
  });

  it("hands the read the To-Do's tanking leagues and the week's Out calls, and pushes only the league left in", async () => {
    const { body } = await run();
    const arg = m.accountHoles.mock.calls[0][0];
    expect([...arg.tanking]).toEqual(["202"]);
    expect(arg.overrides).toEqual({ p9: "OUT" });
    expect(arg.sleeperUserId).toBe("111");
    expect(arg.scoreFn("p1")).toBe(5000);
    expect(m.sendPush).toHaveBeenCalledTimes(1);
    expect((m.sendPush.mock.calls[0] as unknown[])[3]).toMatchObject({ tag: "lineup-hole-A" });
    expect(db.upserts).toEqual([[{ user_id: "u1", kind: "lineup_hole", ref: "A:2026:14:RB:p1:0" }]]);
    expect(body).toMatchObject({ alerts: 1, sent: 1, holes: 2 });
  });

  it("pushes a hole once: the next run the same Sunday sends nothing for it", async () => {
    await run();
    await run();
    expect(m.sendPush).toHaveBeenCalledTimes(1);
  });

  it("pushes a league again when a new hole opens there", async () => {
    await run();
    m.accountHoles.mockResolvedValue({
      leagues: [{ ...hole("A"), emptySlots: [...hole("A").emptySlots, { slot: "WR", playerId: null, reason: "none" }], refs: [...hole("A").refs, "A:2026:14:WR:none:0"] }],
      unread: 0, listFailed: false,
    });
    await run();
    expect(m.sendPush).toHaveBeenCalledTimes(2);
  });

  it("sends nothing and reads no league when Empty starting slots is switched off", async () => {
    db.settings = [{ user_id: "u1", settings: { todoKindsOff: ["emptySlot"] } }];
    const { body } = await run("?dry=1");
    expect(m.accountHoles).not.toHaveBeenCalled();
    expect(body.reports[0].skipped).toContain("switched off");
  });

  it("dry run: answers with every league and what is new, sends nothing, writes nothing, needs no keys", async () => {
    db.sent.add("A:2026:14:RB:p1:0");
    const { body } = await run("?dry=1");
    expect(m.sendPush).not.toHaveBeenCalled();
    expect(m.getVapidKeys).not.toHaveBeenCalled();
    expect(db.upserts).toEqual([]);
    expect(body.dry).toBe(true);
    const leagues = body.reports[0].leagues;
    expect(leagues.map((l: { leagueId: string }) => l.leagueId)).toEqual(["A", "202", "N"]);
    expect(leagues[0].isNew).toBe(false);
    expect(leagues[1].skip).toBe("tanking");
  });
});
