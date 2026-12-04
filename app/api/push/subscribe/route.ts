// ============================================================
// /api/push/subscribe — turn push alerts on or off for this device (site revamp R14b)
// ============================================================
// POST { endpoint, keys: { p256dh, auth } }: saves the device's Web Push
// subscription to the caller's account. DELETE { endpoint }: removes it. The
// caller's own session does the write (RLS: their rows only). 503 with code
// PUSH_NOT_READY until migration 129 has run.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { logger } from "../../../../lib/logger";

const log = logger("api/push/subscribe");

/** Web Push endpoints are https URLs on the push services; anything else is refused. */
const MAX_ENDPOINT = 1024;
const MAX_KEY = 256;

function readBody(raw: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  const b = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof b?.endpoint === "string" ? b.endpoint : "";
  const p256dh = typeof b?.keys?.p256dh === "string" ? b.keys.p256dh : "";
  const auth = typeof b?.keys?.auth === "string" ? b.keys.auth : "";
  if (!endpoint.startsWith("https://") || endpoint.length > MAX_ENDPOINT) return null;
  if (!p256dh || !auth || p256dh.length > MAX_KEY || auth.length > MAX_KEY) return null;
  return { endpoint, p256dh, auth };
}

/** Postgres "relation does not exist" (migration 129 not run). */
const missingTable = (code: string | undefined) => code === "42P01" || code === "PGRST205";

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 20, 10 * 60_000, "push-subscribe");
  if (!rl.allowed) return rl.response;
  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;
  const body = readBody(await req.json().catch(() => null));
  if (!body) return apiError("Not a push subscription", 400, "BAD_SUBSCRIPTION");
  const { error } = await caller.supabase.from("push_subscriptions").upsert({
    user_id: caller.user.id,
    endpoint: body.endpoint,
    p256dh: body.p256dh,
    auth: body.auth,
    user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
    failures: 0,
  }, { onConflict: "endpoint" });
  if (error) {
    if (missingTable(error.code)) return apiError("Push alerts aren't set up yet", 503, "PUSH_NOT_READY");
    log.error("push subscription save failed", { err: error.message, code: error.code });
    return apiError("Couldn't save this device", 500, "SAVE_FAILED");
  }
  return Response.json({ ok: true });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 20, 10 * 60_000, "push-subscribe");
  if (!rl.allowed) return rl.response;
  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;
  const b = (await req.json().catch(() => null)) as { endpoint?: unknown } | null;
  const endpoint = typeof b?.endpoint === "string" ? b.endpoint : "";
  if (!endpoint) return apiError("No endpoint", 400, "BAD_SUBSCRIPTION");
  const { error } = await caller.supabase.from("push_subscriptions").delete().eq("user_id", caller.user.id).eq("endpoint", endpoint);
  if (error && !missingTable(error.code)) {
    log.error("push subscription removal failed", { err: error.message, code: error.code });
    return apiError("Couldn't turn alerts off", 500, "DELETE_FAILED");
  }
  return Response.json({ ok: true });
}
