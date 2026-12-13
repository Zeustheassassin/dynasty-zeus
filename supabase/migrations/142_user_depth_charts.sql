-- ============================================================
-- DynastyZeus — Migration 142
-- Run in the Supabase SQL editor after migration 141. The code can deploy
-- first: until this runs, Players → Depth Charts keeps the user's chart in
-- this browser only (the Supabase read / write fails quietly and is logged),
-- so nothing breaks.
-- ============================================================
-- Stage D2 of the offseason depth chart plan (2026-12-13): the user's own
-- projected depth chart for next season, every NFL team's QB / RB / WR / TE
-- ladder (lib/depthChartBuilder.ts, hooks/useDepthChart.ts).
--
-- One row per user, per season the chart is for, per day it was saved (UTC):
-- each save rewrites that day's row, so the rows are a dated history of what
-- the user thought and when (D6 grades it against what happened), and the
-- newest day is the chart in use. `chart` holds only what the user set:
--   rooms  teamId → position → ordered entries: a Sleeper player id, or a
--          draft add "draft:<round>:<key>" (round 1, 2, 3, or 4 = Day 3).
--          A room the user never touched is absent: it follows Sleeper's.
--   moves  Sleeper player id → { "to": teamId | null } (null = leaving, team
--          unknown). Where a player goes; whether he leaves is the user's
--          stays / goes call (nfl_contract_overrides, 097) when that call is
--          for this season.
--
-- Named user_depth_charts, not nfl_depth_charts: that name is migration 112's
-- ESPN weekly charts (the model's input). A first draft of this file used it,
-- and CREATE TABLE IF NOT EXISTS skipped the table.
--
-- Additive: one new table. No DROP, DELETE, TRUNCATE or ALTER of anything
-- that exists. The policy is created only when it's missing, so the file can
-- be re-run without dropping anything.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.user_depth_charts (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  season     smallint    NOT NULL CHECK (season BETWEEN 2020 AND 2100),
  day        date        NOT NULL,
  chart      jsonb       NOT NULL DEFAULT '{}'::jsonb
                         CHECK (jsonb_typeof(chart) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, season, day)
);

COMMENT ON TABLE public.user_depth_charts IS
  'The user''s projected NFL depth chart for a season, one row per day saved (migration 142, offseason depth chart plan D2). Newest day = in use; older days = the dated history.';

ALTER TABLE public.user_depth_charts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_depth_charts'
      AND policyname = 'user_depth_charts_self'
  ) THEN
    CREATE POLICY "user_depth_charts_self" ON public.user_depth_charts FOR ALL
      USING      (auth.uid()::text = user_id::text)
      WITH CHECK (auth.uid()::text = user_id::text);
  END IF;
END $$;

-- Explicit grants: Supabase removes implicit default grants on new objects.
-- The app reads and writes as the signed-in user's own client (RLS-scoped);
-- the projection cron (D3) reads with the service role. No anon access.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_depth_charts TO authenticated;
GRANT ALL                            ON public.user_depth_charts TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('142_user_depth_charts', 'the user''s projected NFL depth chart per season, one row per day saved (offseason depth chart plan D2)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
