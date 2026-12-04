// ============================================================
// GET /api/push/key — the app's VAPID public key (site revamp R14b)
// ============================================================
// A device needs it to turn push alerts on (PushManager.subscribe). Public by
// design: it only lets the app's own server send to the device. Made on first
// use (lib/server/webPush.ts). 503 until migration 129 has run.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { getVapidKeys } from "../../../../lib/server/webPush";

export async function GET(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 30, 60_000, "push-key");
  if (!rl.allowed) return rl.response;
  const admin = getSupabaseAdmin();
  if (!admin) return apiError("Server misconfiguration", 500, "SERVER_MISCONFIGURED");
  const keys = await getVapidKeys(admin);
  if (!keys) return apiError("Push alerts aren't set up yet", 503, "PUSH_NOT_READY");
  return Response.json({ publicKey: keys.publicKey }, { headers: { "Cache-Control": "no-store" } });
}
