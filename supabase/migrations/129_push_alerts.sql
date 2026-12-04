-- ============================================================
-- DynastyZeus — Migration 129
-- Run in the Supabase SQL editor after migration 128. Order against the
-- deploy doesn't matter: until this has run, turning alerts on says it
-- couldn't be saved and the cron finds nobody to alert.
-- ============================================================
-- Stage R14b of the 2026-12-02 site revamp plan (on-the-clock push to the
-- iPhone home-screen app).
--
--   push_subscriptions   one row per device the account turned alerts on
--                        for (the browser's Web Push subscription). The
--                        account reads, adds and removes its own (RLS); the
--                        cron (service role) reads them all and removes one
--                        the push service says is gone.
--     endpoint    the push service's address for the device (unique)
--     p256dh, auth  the device's keys (the message is encrypted to them)
--     failures    sends that failed in a row (reset by a good one)
--
--   push_sent            what was pushed, so each alert goes out once:
--                        kind 'draft_clock' with ref '<draft id>:<pick no>',
--                        and 'draft_clock_late' for the under-an-hour reminder.
--                        Service role only.
--
--   push_config          one row: the app's VAPID key pair, made by the
--                        server the first time it's needed (lib/server/
--                        webPush.ts), so nothing has to be added to Vercel.
--                        Service role only: no grant to anon or authenticated.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, policies created only when
-- missing, explicit grants, ledger row. No DROP, DELETE, UPDATE or TRUNCATE.
-- Safe to run twice.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint     text        NOT NULL UNIQUE,
  p256dh       text        NOT NULL,
  auth         text        NOT NULL,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  failures     integer     NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

COMMENT ON TABLE public.push_subscriptions IS
  'Devices an account turned push alerts on for (Web Push subscriptions; site revamp R14b). Written by /api/push/subscribe, read by /api/cron/draft-clock.';

CREATE TABLE IF NOT EXISTS public.push_sent (
  user_id uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind    text        NOT NULL,
  ref     text        NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, ref)
);

COMMENT ON TABLE public.push_sent IS
  'Push alerts already sent, so each goes out once (kind draft_clock / draft_clock_late, ref <draft id>:<pick no>; site revamp R14b). Service role only.';

CREATE TABLE IF NOT EXISTS public.push_config (
  id            integer     PRIMARY KEY CHECK (id = 1),
  vapid_public  text        NOT NULL,
  vapid_private text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.push_config IS
  'The app''s VAPID key pair for Web Push, made by the server on first use (lib/server/webPush.ts; site revamp R14b). Service role only.';

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_sent          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_config        ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'push_subscriptions' AND policyname = 'push_subscriptions_self'
  ) THEN
    CREATE POLICY push_subscriptions_self ON public.push_subscriptions FOR ALL TO authenticated
      USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.push_subscriptions, public.push_sent, public.push_config FROM anon;
REVOKE ALL ON public.push_sent, public.push_config FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions, public.push_sent, public.push_config TO service_role;

-- PostgREST picks up the new tables.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('129_push_alerts', 'push_subscriptions (devices with alerts on), push_sent (each alert once), push_config (VAPID keys, service role only); site revamp R14b')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
