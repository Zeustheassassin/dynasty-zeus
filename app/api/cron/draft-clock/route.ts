// ============================================================
// Cron — on-the-clock push alerts (site revamp R14b, 2026-12-03)
// ============================================================
// Every 5 minutes, January to September (vercel.json). For each account with
// a device that turned alerts on (push_subscriptions), reads the account's
// drafts for the season from Sleeper (one call), and for each draft under
// way, rookie draft or startup (startup draft plan S1, 2026-12-09), its
// picks, rosters and traded picks (three calls: the league's traded picks
// for a rookie draft, the draft's own for a startup), builds the
// draft's row the way All My Drafts does (lib/helpers/myDrafts.ts) and sends
// what lib/helpers/draftClockPush.ts calls for. push_sent keeps each alert's
// ref, so a pick is alerted once (and its under-an-hour reminder once).
//
// Cost (measured 2026-12-03 against the main account, before shipping):
// with no device subscribed, one table read and no Sleeper call. Per
// subscribed account, one Sleeper call a run while nothing is drafting
// (the season's draft list: 40 drafts, 35 of them rookie drafts, 0.26 s),
// so 288 calls and 288 short runs a day, January to September; Vercel Pro
// covers that. Each draft under way adds three calls (0.1 s together), so
// all 35 at once is 106 calls a run (about 21 s at the 300-a-minute pacer,
// against Sleeper's 1000 a minute and the app's background share).
//
// Auth and pacing mirror the other crons: Authorization: Bearer CRON_SECRET,
// the service-role client, every Sleeper call through one pacer at
// DRAFT_CLOCK_CRON_RPM and the global budget's background share.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { withConcurrency } from "../../../../lib/sleeperServer";
import { liveLeagueSeasons } from "../../../../lib/leagueChain";
import { SLEEPER_BASE_URL, SLEEPER_BUDGET_JOB_GRACE_MS } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { makePacedFetch } from "../../../../lib/server/simRun";
import { getVapidKeys, sendPush, type PushSubscriptionRow } from "../../../../lib/server/webPush";
import { draftRounds, draftStage, draftTradesSource, myDraftRow, type ListedDraft } from "../../../../lib/helpers/myDrafts";
import { draftClockPushes, type DraftPush } from "../../../../lib/helpers/draftClockPush";
import type { SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "../../../../lib/types";

const log = logger("cron/draft-clock");

export const maxDuration = 120;

/** Sleeper calls a minute for one run (each also takes a background slot in the app-wide budget). */
const DRAFT_CLOCK_CRON_RPM = 300;
/** No new account starts after this long, so a run ends well inside maxDuration. */
const TIME_BUDGET_MS = 90_000;
const CONCURRENCY = 4;

type ListedWithName = ListedDraft & { metadata?: { name?: string } | null };

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;

  const admin = getSupabaseAdmin();
  if (!admin) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const startedAt = Date.now();
  // ── 1. Every device with alerts on, by account ──
  const { data: subRows, error: subErr } = await admin.from("push_subscriptions").select("id,user_id,endpoint,p256dh,auth,failures");
  if (subErr) {
    // Migration 129 not run yet: nothing to do.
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

  const keys = await getVapidKeys(admin);
  if (!keys) return NextResponse.json({ error: "No VAPID keys" }, { status: 500 });

  const { data: links, error: linkErr } = await admin
    .from("user_sleeper_links")
    .select("user_id,sleeper_user_id")
    .in("user_id", [...subsByUser.keys()]);
  if (linkErr) {
    log.error("user_sleeper_links read failed", { err: linkErr.message });
    return NextResponse.json({ error: "DB read failed" }, { status: 500 });
  }

  const { paced, calls } = makePacedFetch(DRAFT_CLOCK_CRON_RPM, "background", startedAt + TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS);
  const { season } = liveLeagueSeasons();
  const now = Date.now();
  let drafting = 0, alerts = 0, sent = 0, gone = 0;

  // ── 2. Each account's drafts under way ──
  await withConcurrency((links ?? []) as { user_id: string; sleeper_user_id: string | null }[], async (link) => {
    if (!link.sleeper_user_id || Date.now() - startedAt > TIME_BUDGET_MS) return;
    const sleeperId = String(link.sleeper_user_id);
    const listed = await paced<ListedWithName[]>(`${SLEEPER_BASE_URL}/user/${encodeURIComponent(sleeperId)}/drafts/nfl/${season}`);
    // Rookie drafts and startups alike (a startup is the same snake order, 25 to 35 rounds).
    const live = (Array.isArray(listed) ? listed : []).filter((d) =>
      d?.status === "drafting" && draftStage(d.status) === "live" && draftRounds(d) != null
        && String(d.type ?? "").toLowerCase() !== "auction" && !!d.league_id);
    drafting += live.length;
    const due: DraftPush[] = [];
    for (const d of live) {
      const [picks, rosters, tradedPicks] = await Promise.all([
        paced<SleeperDraftPick[]>(`${SLEEPER_BASE_URL}/draft/${encodeURIComponent(d.draft_id)}/picks`),
        paced<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${encodeURIComponent(String(d.league_id))}/rosters`),
        paced<SleeperTradedPick[]>(draftTradesSource(d) === "draft"
          ? `${SLEEPER_BASE_URL}/draft/${encodeURIComponent(d.draft_id)}/traded_picks`
          : `${SLEEPER_BASE_URL}/league/${encodeURIComponent(String(d.league_id))}/traded_picks`),
      ]);
      if (!Array.isArray(picks) || !Array.isArray(rosters)) continue;
      const row = myDraftRow({
        draft: d,
        leagueName: d.metadata?.name || "Your league",
        userId: sleeperId,
        rosters,
        userMap: {},
        tradedPicks: Array.isArray(tradedPicks) ? tradedPicks : [],
        picks,
      });
      due.push(...draftClockPushes(row, now));
    }
    if (!due.length) return;

    // ── 3. Each alert once: push_sent keeps the refs. When a draft's first alert and its reminder are both new
    // (the cron first saw the pick in its last hour), only the reminder goes out. ──
    const newOnes: DraftPush[] = [];
    for (const p of due) {
      const { data: inserted, error } = await admin
        .from("push_sent")
        .upsert({ user_id: link.user_id, kind: p.kind, ref: p.ref }, { onConflict: "user_id,kind,ref", ignoreDuplicates: true })
        .select("ref");
      if (error) { log.error("push_sent write failed", { err: error.message }); continue; }
      if (inserted && inserted.length) newOnes.push(p);
    }
    const byDraft = new Map<string, DraftPush>();
    for (const p of newOnes) byDraft.set(p.tag, p);
    for (const p of byDraft.values()) {
      alerts++;
      const r = await sendPush(admin, keys, subsByUser.get(link.user_id) ?? [], { title: p.title, body: p.body, url: p.url, tag: p.tag });
      sent += r.sent;
      gone += r.gone;
    }
  }, CONCURRENCY);

  const summary = { accounts: subsByUser.size, drafting, alerts, sent, gone, calls: calls(), ms: Date.now() - startedAt };
  if (alerts) log.info("draft clock alerts", summary);
  return NextResponse.json(summary);
}
