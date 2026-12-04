"use client";
// ============================================================
// usePushAlerts — on-the-clock alerts on this device (stage R14b of the
// 2026-12-02 site revamp plan)
// ============================================================
// Registers the service worker (public/sw.js), reads whether this device has
// alerts on, and turns them on or off: the browser's Web Push subscription
// (made with the app's VAPID public key, GET /api/push/key) saved to the
// account (POST / DELETE /api/push/subscribe). The cron
// (app/api/cron/draft-clock) sends to every device saved.
//
// An iPhone takes push alerts only in the home-screen app (iOS 16.4 on), so
// in Safari itself this says how to add it instead of offering a button.
// ============================================================
import { useCallback, useEffect, useState } from "react";
import { logger } from "../lib/logger";

const log = logger("hooks/usePushAlerts");

// Loaded on a tap only: All My Drafts (and its tests) render the card without the Supabase client.
const db = async () => (await import("../lib/supabaseclient")).supabase;

export type PushSupport =
  /** Checking (before mount). */
  | "unknown"
  /** This browser has no Web Push. */
  | "unsupported"
  /** An iPhone or iPad in Safari: alerts work only once added to the home screen. */
  | "ios-browser"
  | "supported";

export interface UsePushAlertsReturn {
  support: PushSupport;
  /** The browser's permission for notifications ("default" = never asked). */
  permission: NotificationPermission | "unknown";
  /** This device has a subscription the account holds. */
  on: boolean;
  busy: boolean;
  /** What went wrong last, in plain words; null when nothing did. */
  error: string | null;
  /** What the last action did, in plain words ("Test sent"). */
  notice: string | null;
  enable: () => void;
  disable: () => void;
  sendTest: () => void;
}

/** How long the server holds a test alert, so the phone can be locked first. */
const TEST_DELAY_S = 10;

/** The VAPID public key (base64url) as the bytes PushManager.subscribe takes. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function detectSupport(): PushSupport {
  if (typeof window === "undefined" || typeof navigator === "undefined") return "unknown";
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "ios-browser";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  return "supported";
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await (await db()).auth.getSession();
  if (!session?.access_token) throw new Error("Sign in first.");
  return { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` };
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  if (body?.code === "PUSH_NOT_READY") return "Alerts aren't set up on the server yet (migration 129).";
  return body?.error || `The server answered ${res.status}.`;
}

export function usePushAlerts(): UsePushAlertsReturn {
  const [support, setSupport] = useState<PushSupport>("unknown");
  const [permission, setPermission] = useState<NotificationPermission | "unknown">("unknown");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Registers the worker and reads this device's state, once mounted (the browser's APIs aren't there before).
  useEffect(() => {
    let cancelled = false;
    const s = detectSupport();
    // The browser's capabilities can only be read once mounted.
    setSupport(s);
    if (s !== "supported") return;
    setPermission(Notification.permission);
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => { if (!cancelled) setOn(!!sub && Notification.permission === "granted"); },
        (e: unknown) => log.warn("service worker registration failed", { err: String(e) }));
    return () => { cancelled = true; };
  }, []);

  const enable = useCallback(() => {
    if (support !== "supported" || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    void (async () => {
      try {
        // Asked straight from the tap: iOS only shows the prompt for a user's own action.
        const granted = await Notification.requestPermission();
        setPermission(granted);
        if (granted !== "granted") {
          setError(granted === "denied" ? "Notifications are blocked for this app. Allow them in the phone's Settings, then try again." : "Notifications weren't allowed.");
          return;
        }
        const keyRes = await fetch("/api/push/key", { cache: "no-store" });
        if (!keyRes.ok) { setError(await readError(keyRes)); return; }
        const { publicKey } = (await keyRes.json()) as { publicKey: string };
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
        }
        const res = await fetch("/api/push/subscribe", { method: "POST", headers: await authHeaders(), body: JSON.stringify(sub.toJSON()) });
        if (!res.ok) { setError(await readError(res)); return; }
        setOn(true);
        setNotice("Alerts are on for this device.");
      } catch (e: unknown) {
        log.warn("turning alerts on failed", { err: String(e) });
        setError(e instanceof Error ? e.message : "Couldn't turn alerts on.");
      } finally {
        setBusy(false);
      }
    })();
  }, [support, busy]);

  const disable = useCallback(() => {
    if (support !== "supported" || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          const res = await fetch("/api/push/subscribe", { method: "DELETE", headers: await authHeaders(), body: JSON.stringify({ endpoint: sub.endpoint }) });
          if (!res.ok) { setError(await readError(res)); return; }
          await sub.unsubscribe();
        }
        setOn(false);
        setNotice("Alerts are off for this device.");
      } catch (e: unknown) {
        log.warn("turning alerts off failed", { err: String(e) });
        setError(e instanceof Error ? e.message : "Couldn't turn alerts off.");
      } finally {
        setBusy(false);
      }
    })();
  }, [support, busy]);

  const sendTest = useCallback(() => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    void (async () => {
      try {
        // The server waits before sending, so the phone can be locked or the app left first: an iPhone may not pop
        // an alert for the app that is on screen (the user's first test reached Apple and showed nothing).
        setNotice(`Sending in ${TEST_DELAY_S} seconds. Lock your phone or go to its Home screen now: an iPhone may not show an alert for the app that's open.`);
        const res = await fetch(`/api/push/test?delay=${TEST_DELAY_S}`, { method: "POST", headers: await authHeaders() });
        if (!res.ok) { setNotice(null); setError(await readError(res)); return; }
        const r = (await res.json()) as { sent: number; gone: number; failed: number };
        setNotice(r.sent
          ? `Test sent to ${r.sent} device${r.sent === 1 ? "" : "s"}. If nothing showed, check Settings → Notifications → DynastyZeus and any Focus mode.`
          : "The test didn't reach a device. Turn alerts off and on again.");
      } catch (e: unknown) {
        log.warn("test alert failed", { err: String(e) });
        setError(e instanceof Error ? e.message : "Couldn't send a test.");
      } finally {
        setBusy(false);
      }
    })();
  }, [busy]);

  return { support, permission, on, busy, error, notice, enable, disable, sendTest };
}
