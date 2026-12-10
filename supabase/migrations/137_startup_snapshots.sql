-- ============================================================
-- DynastyZeus — Migration 137
-- Run in the Supabase SQL editor after migration 136. The code that uses it
-- can deploy first: until this runs no startup is saved (the app logs one
-- warning a visit and tries again the next), Draft → History → Saved startups
-- says it needs this migration, and the Startup Board's own Report view works
-- as it does without it.
-- ============================================================
-- startup_snapshots: each startup draft the user is in, saved on its own
-- (startup draft plan S8, 2026-12-10: "After the draft: report, saved startups,
-- grade blend against each side a season on").
--
-- One row per user per Sleeper draft. `snapshot` (lib/helpers/startupSnapshot.ts
-- StartupSnapshotData) holds the board the startup was drafted on, as it stood
-- the first time the app saw the startup under way or finished (every row with
-- the model's value, FantasyCalc's league value, the blend, Sleeper's ADP), the
-- picks, the team names, which rosters were the user's, and the league's lineup
-- and scoring that day. The board is written once and never again; the picks
-- are written again when the startup finishes (status 'live' → 'done').
--
-- Why a table of its own and not league_draft_snapshots (025): a kicker
-- startup and the rookie draft that follows it are two drafts of one league in
-- one season, and the saved rookie drafts are told apart by league + season.
--
-- Written and read by the browser as the signed-in user
-- (hooks/useAutoStartupSnapshots.ts, hooks/useSavedStartups.ts). Owner-only RLS.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, explicit grants, RLS + policy,
-- ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.startup_snapshots (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  draft_id    text        NOT NULL,
  league_id   text        NOT NULL,
  season      text        NOT NULL,
  league_name text        NOT NULL DEFAULT '',
  status      text        NOT NULL CHECK (status IN ('live', 'done')),
  board_at    timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  snapshot    jsonb       NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, draft_id)
);

COMMENT ON TABLE public.startup_snapshots IS
  'Startup drafts saved on their own, one per user per Sleeper draft: the board as it stood when first seen (model, FantasyCalc, blend), the picks, the league''s lineup and scoring (lib/helpers/startupSnapshot.ts). Read by Draft → History → Saved startups for the report and the grade a season on.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.startup_snapshots TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.startup_snapshots TO service_role;

ALTER TABLE public.startup_snapshots ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'startup_snapshots' AND policyname = 'Users manage their own saved startups'
  ) THEN
    CREATE POLICY "Users manage their own saved startups"
      ON public.startup_snapshots
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- PostgREST picks up the new table.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('137_startup_snapshots', 'startup_snapshots (each startup draft saved on its own: the board as first seen, the picks, the league''s lineup and scoring; startup draft plan S8)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
