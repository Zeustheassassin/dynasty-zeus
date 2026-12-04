// ============================================================
// Web Push, server side (stage R14b of the 2026-12-02 site revamp plan). SERVER-ONLY.
// ============================================================
// The VAPID key pair identifies the app to the push services (Apple's for an
// iPhone home-screen app). It's made the first time it's needed and kept in
// push_config (migration 129: service role only), so nothing has to be added
// to Vercel. VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in the environment win when
// both are set (a key rotated by hand). Changing the pair later strands every
// subscription made under the old one: each device has to turn alerts on again.
// ============================================================

import webpush from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "../logger";

const log = logger("lib/server/webPush");

export interface VapidKeys { publicKey: string; privateKey: string }

/** The VAPID subject: how a push service reaches the app's owner if something goes wrong. The site's address (no
 *  personal address goes to Apple or Google). */
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "https://dynasty-zeus.vercel.app";

let cached: VapidKeys | null = null;

/** The key pair: the environment's, else push_config's, made and stored on first use. Null when it can't be read
 *  or stored (migration 129 not run). */
export async function getVapidKeys(admin: SupabaseClient): Promise<VapidKeys | null> {
  if (cached) return cached;
  const envPublic = process.env.VAPID_PUBLIC_KEY, envPrivate = process.env.VAPID_PRIVATE_KEY;
  if (envPublic && envPrivate) return (cached = { publicKey: envPublic, privateKey: envPrivate });
  const read = async (): Promise<VapidKeys | null> => {
    const { data, error } = await admin.from("push_config").select("vapid_public,vapid_private").eq("id", 1).maybeSingle();
    if (error) { log.error("push_config read failed", { err: error.message }); return null; }
    const row = data as { vapid_public?: string; vapid_private?: string } | null;
    return row?.vapid_public && row.vapid_private ? { publicKey: row.vapid_public, privateKey: row.vapid_private } : null;
  };
  const found = await read();
  if (found) return (cached = found);
  const made = webpush.generateVAPIDKeys();
  // Two first uses at once: the row both insert is one (id = 1), so the second insert does nothing and both read
  // back the first.
  const { error } = await admin
    .from("push_config")
    .upsert({ id: 1, vapid_public: made.publicKey, vapid_private: made.privateKey }, { onConflict: "id", ignoreDuplicates: true });
  if (error) { log.error("push_config write failed", { err: error.message }); return null; }
  const stored = await read();
  if (stored) log.info("VAPID keys made");
  return (cached = stored);
}

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failures?: number;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

/** A subscription is dropped after this many failed sends in a row (a gone one, 404 / 410, at once). */
const MAX_FAILURES = 5;
/** A push the device can't take within a day is dropped (an on-the-clock alert is stale by then). */
const TTL_S = 24 * 60 * 60;

export interface SendResult { sent: number; gone: number; failed: number }

/**
 * Sends one message to each subscription. A device the push service says is gone (404 / 410) is removed; any other
 * failure counts against it and it is removed after MAX_FAILURES in a row. A good send resets the count.
 */
export async function sendPush(admin: SupabaseClient, keys: VapidKeys, subs: readonly PushSubscriptionRow[], msg: PushMessage): Promise<SendResult> {
  const result: SendResult = { sent: 0, gone: 0, failed: 0 };
  const payload = JSON.stringify(msg);
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: TTL_S, urgency: "high", topic: msg.tag?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined, vapidDetails: { subject: VAPID_SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey } },
      );
      result.sent++;
      const { error } = await admin.from("push_subscriptions").update({ last_sent_at: new Date().toISOString(), failures: 0 }).eq("id", s.id);
      if (error) log.warn("push_subscriptions update failed", { err: error.message });
    } catch (e: unknown) {
      const status = (e as { statusCode?: number })?.statusCode;
      const gone = status === 404 || status === 410;
      const failures = (s.failures ?? 0) + 1;
      if (gone || failures >= MAX_FAILURES) {
        result.gone++;
        const { error } = await admin.from("push_subscriptions").delete().eq("id", s.id);
        if (error) log.error("push subscription removal failed", { err: error.message });
      } else {
        result.failed++;
        const { error } = await admin.from("push_subscriptions").update({ failures }).eq("id", s.id);
        if (error) log.warn("push_subscriptions update failed", { err: error.message });
      }
      log.warn("push send failed", { status, gone, err: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}
