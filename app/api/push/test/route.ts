// ============================================================
// POST /api/push/test — send a test alert to the caller's devices (site revamp R14b)
// ============================================================
// So turning alerts on can be checked on the phone straight away, out of
// draft season. The caller's devices only; the service role reads and sends
// (lib/server/webPush.ts). Answers { sent, gone, failed }.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { getVapidKeys, sendPush, type PushSubscriptionRow } from "../../../../lib/server/webPush";
import { DRAFT_ALERT_URL } from "../../../../lib/helpers/draftClockPush";
import { logger } from "../../../../lib/logger";

const log = logger("api/push/test");

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 6, 10 * 60_000, "push-test");
  if (!rl.allowed) return rl.response;
  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;
  const admin = getSupabaseAdmin();
  if (!admin) return apiError("Server misconfiguration", 500, "SERVER_MISCONFIGURED");
  const keys = await getVapidKeys(admin);
  if (!keys) return apiError("Push alerts aren't set up yet", 503, "PUSH_NOT_READY");
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id,user_id,endpoint,p256dh,auth,failures")
    .eq("user_id", caller.user.id);
  if (error) {
    log.error("push subscriptions read failed", { err: error.message });
    return apiError("Couldn't read your devices", 500, "READ_FAILED");
  }
  const subs = (data ?? []) as PushSubscriptionRow[];
  if (!subs.length) return apiError("No device has alerts on", 404, "NO_DEVICES");
  const result = await sendPush(admin, keys, subs, {
    title: "DynastyZeus alerts are on",
    body: "This is how an on-the-clock alert will look. Tap to open All My Drafts.",
    url: DRAFT_ALERT_URL,
    tag: "test",
  });
  return Response.json(result);
}
