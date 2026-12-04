-- ============================================================
-- DynastyZeus — Migration 130
-- Run in the Supabase SQL editor after migration 129. Order against the
-- deploy doesn't matter: until this has run, Settings are kept on each device
-- only (and say so), and Upkeep says no backup has been logged yet.
-- ============================================================
-- Stage R17 of the 2026-12-02 site revamp plan (Settings & Upkeep).
--
--   user_settings   one row per account: the Settings page's choices (To-Do
--                   kinds switched off, the tanking-league swap points, the
--                   phone bar's third slot) and Upkeep's Done marks, as one
--                   jsonb. The account reads and writes its own (RLS), so a
--                   choice made on the computer holds on the phone.
--
--   backup_runs     one row per finished weekly backup, written by
--                   scripts/backup-supabase.ps1 through psql once pg_dump
--                   has succeeded (Windows scheduled task "DynastyZeus weekly
--                   backup"). Upkeep shows the newest. No user data in it:
--                   when, the file's name and size, and the computer's name.
--                   Signed-in accounts may read it; only the script (the
--                   database owner) and the service role write it.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, policies created only when
-- missing, explicit grants, ledger row. No DROP, DELETE, UPDATE or TRUNCATE.
-- Safe to run twice.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id    uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  settings   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.user_settings IS
  'The Settings page''s choices and Upkeep''s Done marks, one jsonb per account (site revamp R17; lib/settings/appSettings.ts).';

CREATE TABLE IF NOT EXISTS public.backup_runs (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ran_at     timestamptz NOT NULL DEFAULT now(),
  file_name  text        NOT NULL,
  size_bytes bigint,
  host       text
);

CREATE INDEX IF NOT EXISTS backup_runs_ran_at_idx ON public.backup_runs (ran_at DESC);

COMMENT ON TABLE public.backup_runs IS
  'Finished weekly pg_dump backups, written by scripts/backup-supabase.ps1 (site revamp R17). Upkeep shows the newest.';

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_runs   ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_settings' AND policyname = 'user_settings_self'
  ) THEN
    CREATE POLICY user_settings_self ON public.user_settings FOR ALL TO authenticated
      USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'backup_runs' AND policyname = 'backup_runs_read'
  ) THEN
    CREATE POLICY backup_runs_read ON public.backup_runs FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.user_settings, public.backup_runs FROM anon;
REVOKE ALL ON public.backup_runs FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_settings TO authenticated;
GRANT SELECT ON public.backup_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_settings, public.backup_runs TO service_role;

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
    VALUES ('130_settings_and_backups', 'user_settings (Settings page choices + Upkeep Done marks, synced per account), backup_runs (weekly pg_dump log, read by Upkeep); site revamp R17')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
