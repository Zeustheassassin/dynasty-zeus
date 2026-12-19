// ============================================================
// Cron — the Sunday lineup-holes phone alert (stage W9 of the 2026-12-12
// competitor sweep)
// ============================================================
// Sunday mornings, September to January (vercel.json): at 14:00 UTC (9 am
// Eastern in winter, 10 in September and October), and again at 11:45
// Eastern, after the 1 pm games' inactives are out (15:45 UTC in September
// and October, 16:45 from November). For each account with a device that
// turned alerts on (push_subscriptions), every in-season league's holes
// through the app's own Lineup Coach run (lib/server/lineupHoles.ts), and one
// push a league with a hole it hasn't pushed (lib/helpers/lineupHolesPush.ts).
// Left out: the To-Do's "Empty starting slots" switched off on Settings, the
// leagues the To-Do reads as tanking (as the app last saved them,
// AppSettings.todoTanking), and a team with no game this week (in the
// playoffs: no game that counts, lib/helpers/playoffBracket.ts).
//
// `?dry=1` reads the same and sends nothing, writes nothing: it answers with
// every league's holes, skip and push (the check before the cron was switched
// on, and any time after). scripts/model/lineup-holes-dry-run.ts does the same
// from a computer, read-only, without the cron secret.
//
// Cost: with no device subscribed, one table read and no Sleeper call. With
// one, per run: Sleeper's state and player map (2 calls, the map ~5 MB),
// ESPN's scoreboard and injury report (2), and per account its league list
// plus 2 calls a league in season (rosters, this week's matchups): about 75
// calls on the user's 36 leagues, under 20 s at the pacer below. In a league's
// playoffs one more (its winners bracket; a second where its losers bracket
// counts): about 110.
//
// Auth and pacing mirror the other crons: Authorization: Bearer CRON_SECRET,
// the service-role client, every Sleeper call through one pacer at
// LINEUP_HOLES_CRON_RPM and the global budget's background share.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { withConcurrency } from "../../../../lib/sleeperServer";
import { SLEEPER_BUDGET_JOB_GRACE_MS } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { makePacedFetch } from "../../../../lib/server/simRun";
import { getFcValues } from "../../../../lib/server/fcValues";
import { getVapidKeys, sendPush, type PushSubscriptionRow } from "../../../../lib/server/webPush";
import { accountLineupHoles, loadLineupHolesWeek, type LeagueHoles } from "../../../../lib/server/lineupHoles";
import { LINEUP_HOLE_KIND } from "../../../../lib/helpers/lineupHolesPush";
import { normalizeSettings } from "../../../../lib/settings/appSettings";
import type { LineupAvailabilityOverride } from "../../../../lib/types";

const log = logger("cron/lineup-holes");

export const maxDuration = 300;

/** Sleeper calls a minute for one run (each also takes a background slot in the app-wide budget). */
const LINEUP_HOLES_CRON_RPM = 300;
/** No new account starts after this long, so a run ends well inside maxDuration. */
const TIME_BUDGET_MS = 200_000;
const CONCURRENCY = 2;

interface AccountReport {
  account: string;
  skipped?: string;
  leagues?: Array<Pick<LeagueHoles, "leagueId" | "leagueName" | "skip" | "refs"> & { title: string | null; body: string | null; isNew?: boolean }>;
  unread?: number;
}

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;
  const dry = req.nextUrl.searchParams.get("dry") === "1";

  const admin = getSupabaseAdmin();
  if (!admin) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const startedAt = Date.now();
  // ── 1. Every device with alerts on, by account ──
  const { data: subRows, error: subErr } = await admin.from("push_subscriptions").select("id,user_id,endpoint,p256dh,auth,failures");
  if (subErr) {
    log.warn("push_subscriptions read failed", { err: subErr.message });
    return NextResponse.json({ accounts: 0, note: "push_subscriptions unreadable" });
  }
  const subsByUser = new Map<string, PushSubscriptionRow[]>();
  for (const s of (subRows ?? []) as PushSubscriptionRow[]) {
    const list = subsByUser.get(s.user_id) ?? [];
    list.push(s);
    subsByUser.set(s.user_id, list);
  }
  if (!subsByUser.size) return NextResponse.json({ accounts: 0, calls: 0 });

  const keys = dry ? null : await getVapidKeys(admin);
  if (!dry && !keys) return NextResponse.json({ error: "No VAPID keys" }, { status: 500 });

  const userIds = [...subsByUser.keys()];
  const [{ data: links, error: linkErr }, { data: settingRows, error: settingsErr }] = await Promise.all([
    admin.from("user_sleeper_links").select("user_id,sleeper_user_id").in("user_id", userIds),
    admin.from("user_settings").select("user_id,settings").in("user_id", userIds),
  ]);
  if (linkErr) {
    log.error("user_sleeper_links read failed", { err: linkErr.message });
    return NextResponse.json({ error: "DB read failed" }, { status: 500 });
  }
  // No settings row (or migration 130 missing): the defaults, so every league is read and nothing is held back.
  if (settingsErr) log.warn("user_settings read failed", { err: settingsErr.message });
  const settingsOf = new Map(((settingRows ?? []) as { user_id: string; settings: unknown }[]).map((r) => [r.user_id, normalizeSettings(r.settings)]));

  // ── 2. The week every league is read against ──
  const { paced, calls } = makePacedFetch(LINEUP_HOLES_CRON_RPM, "background", startedAt + TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS);
  const read = await loadLineupHolesWeek(paced);
  if (!read.ok) return NextResponse.json({ accounts: subsByUser.size, note: read.why, calls: calls() });
  const week = read.week;
  if (!read.week.injuriesFresh) log.warn("ESPN's injury report unread: Sleeper's statuses only");

  // FantasyCalc's redraft values (superflex) only order players of the same standing; none = roster order.
  const fc = await getFcValues(2, false);
  const redraft: Record<string, number> = {};
  for (const e of fc?.data ?? []) {
    const sid = e.player?.sleeperId;
    if (sid != null && typeof e.value === "number" && e.player?.position !== "PICK") redraft[String(sid)] = e.value;
  }
  const scoreFn = (id: string) => redraft[id] ?? 0;

  let alerts = 0, sent = 0, gone = 0, holes = 0;
  const reports: AccountReport[] = [];

  // ── 3. Each account's leagues ──
  await withConcurrency((links ?? []) as { user_id: string; sleeper_user_id: string | null }[], async (link) => {
    if (!link.sleeper_user_id || Date.now() - startedAt > TIME_BUDGET_MS) return;
    const report: AccountReport = { account: link.user_id.slice(0, 8) };
    reports.push(report);
    const settings = settingsOf.get(link.user_id) ?? normalizeSettings(null);
    if (settings.todoKindsOff.includes("emptySlot")) { report.skipped = "Empty starting slots switched off"; return; }

    const { data: overrideRows, error: overrideErr } = await admin.from("lineup_availability_overrides")
      .select("player_id,availability").eq("user_id", link.user_id).eq("season", Number(week.season)).eq("week", week.week);
    if (overrideErr) log.warn("lineup_availability_overrides read failed", { err: overrideErr.message });
    const overrides: Record<string, LineupAvailabilityOverride> = {};
    for (const r of (overrideRows ?? []) as { player_id: string; availability: LineupAvailabilityOverride }[]) overrides[String(r.player_id)] = r.availability;

    let account;
    try {
      account = await accountLineupHoles({
        sleeper: paced, week, sleeperUserId: String(link.sleeper_user_id), overrides,
        tanking: new Set(settings.todoTanking?.leagues ?? []), scoreFn, losersBracket: settings,
        archived: new Set(settings.archivedLeagues),
      });
    } catch (err) {
      // A budget timeout or a thrown fetch: this account waits for the next run.
      log.warn("lineup holes for an account failed", { err: err instanceof Error ? err.message : String(err) });
      report.skipped = "read failed";
      return;
    }
    if (account.listFailed) { report.skipped = "league list unread"; return; }
    report.unread = account.unread;
    report.leagues = [];

    for (const league of account.leagues) {
      holes += league.emptySlots.length;
      const row = { leagueId: league.leagueId, leagueName: league.leagueName, skip: league.skip, refs: league.refs, title: league.push?.title ?? null, body: league.push?.body ?? null };
      report.leagues.push(row);
      if (!league.push || league.skip) continue;
      if (dry) {
        // What would be new: the refs push_sent doesn't hold yet.
        const { data: had, error } = await admin.from("push_sent").select("ref").eq("user_id", link.user_id).eq("kind", LINEUP_HOLE_KIND).in("ref", league.refs);
        if (error) log.warn("push_sent read failed", { err: error.message });
        const held = new Set(((had ?? []) as { ref: string }[]).map((r) => r.ref));
        (row as { isNew?: boolean }).isNew = league.refs.some((r) => !held.has(r));
        continue;
      }
      // ── 4. Each hole once: push_sent keeps the refs, and a league is pushed when any of its holes is new. ──
      const { data: inserted, error } = await admin
        .from("push_sent")
        .upsert(league.refs.map((ref) => ({ user_id: link.user_id, kind: LINEUP_HOLE_KIND, ref })), { onConflict: "user_id,kind,ref", ignoreDuplicates: true })
        .select("ref");
      if (error) { log.error("push_sent write failed", { err: error.message }); continue; }
      if (!inserted || !inserted.length) continue;
      alerts++;
      const r = await sendPush(admin, keys!, subsByUser.get(link.user_id) ?? [], league.push);
      sent += r.sent;
      gone += r.gone;
    }
  }, CONCURRENCY);

  const summary = {
    dry, season: week.season, week: week.week, accounts: subsByUser.size, holes, alerts, sent, gone,
    injuriesFresh: week.injuriesFresh, calls: calls(), ms: Date.now() - startedAt,
  };
  if (alerts) log.info("lineup hole alerts", summary);
  return NextResponse.json(dry ? { ...summary, reports } : summary);
}
