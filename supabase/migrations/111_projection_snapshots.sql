-- ============================================================
-- DynastyZeus — Migration 111
-- Run in the Supabase SQL editor after migration 110. The projection-snapshot
-- cron (app/api/cron/projection-snapshots) writes here; until this runs, the
-- cron answers 500 and saves nothing. Nothing in the app reads these tables
-- yet, so the order against the deploy doesn't matter otherwise.
-- ============================================================
-- Stage 1 of the 2026-11-29 prediction-model plan: keep every outside
-- projection as it stood before the games, and the real stat lines after, so
-- the model can be graded against them (report card, backtest) and the
-- sources can be compared with each other. Outside sources don't all keep
-- their old weeks (numberFire shows only the current week), so what isn't
-- saved now is gone.
--
--   projection_snapshots      one row per save: season, week, label
--                             ('routine:2026-12-01', 'pre_kickoff:<kickoff ISO>',
--                             'backfill:<source>'), when, and per-source counts
--   projection_snapshot_rows  one row per player per source in a save: the
--                             source's name / position / team, the Sleeper id
--                             it matched (null = no match), the source's own
--                             points (FantasyPros PPR, numberFire and ESPN
--                             their default, Sleeper none) and the stat line in
--                             Sleeper stat keys (scored later with any league's
--                             rules by computeLeagueFpts)
--   nfl_weekly_actuals        Sleeper's real stat line per skill player per
--                             week, re-pulled Tuesday / Wednesday / Friday so
--                             stat corrections land
--
-- Shared, not per-user (public projections and stats). Read: signed-in users.
-- Write: service_role only (the cron). Purely additive: CREATE TABLE / INDEX
-- IF NOT EXISTS, policies only when missing, explicit GRANTs, ledger row.
-- No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.projection_snapshots (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  season            integer     NOT NULL,
  week              integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  label             text        NOT NULL,
  kind              text        NOT NULL CHECK (kind IN ('routine', 'pre_kickoff', 'backfill')),
  taken_at          timestamptz NOT NULL DEFAULT now(),
  window_kickoff_at timestamptz,                         -- the kickoff a pre_kickoff save is for
  sources           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (season, week, label)
);

CREATE TABLE IF NOT EXISTS public.projection_snapshot_rows (
  id          uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id uuid    NOT NULL REFERENCES public.projection_snapshots (id) ON DELETE CASCADE,
  source      text    NOT NULL CHECK (source IN ('sleeper', 'fantasypros', 'numberfire', 'espn')),
  sleeper_id  text,
  name        text    NOT NULL,
  position    text    NOT NULL,
  team        text,
  fpts        real,
  stats       jsonb   NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS projection_snapshot_rows_snapshot_idx ON public.projection_snapshot_rows (snapshot_id, source);
CREATE INDEX IF NOT EXISTS projection_snapshot_rows_player_idx ON public.projection_snapshot_rows (sleeper_id) WHERE sleeper_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.nfl_weekly_actuals (
  season     integer     NOT NULL,
  week       integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  sleeper_id text        NOT NULL,
  position   text        NOT NULL,
  team       text,                                       -- his Sleeper team when saved
  stats      jsonb       NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, sleeper_id)
);

COMMENT ON TABLE public.projection_snapshots IS
  'One save of the outside projections for a week (migration 111): routine (Tue/Wed/Fri/Sun mornings), pre_kickoff (5–65 min before each kickoff), backfill (past weeks fetched later).';
COMMENT ON TABLE public.projection_snapshot_rows IS
  'One player''s projection from one source in a save (migration 111). stats = Sleeper stat keys; fpts = the source''s own points.';
COMMENT ON TABLE public.nfl_weekly_actuals IS
  'Sleeper''s real stat line per QB/RB/WR/TE per regular-season week (migration 111), refreshed for stat corrections.';

ALTER TABLE public.projection_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_snapshot_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_weekly_actuals ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_snapshots' AND policyname = 'projection_snapshots_read') THEN
    CREATE POLICY projection_snapshots_read ON public.projection_snapshots FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'projection_snapshot_rows' AND policyname = 'projection_snapshot_rows_read') THEN
    CREATE POLICY projection_snapshot_rows_read ON public.projection_snapshot_rows FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_weekly_actuals' AND policyname = 'nfl_weekly_actuals_read') THEN
    CREATE POLICY nfl_weekly_actuals_read ON public.nfl_weekly_actuals FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
END $$;

GRANT SELECT ON public.projection_snapshots, public.projection_snapshot_rows, public.nfl_weekly_actuals TO authenticated;
GRANT ALL ON public.projection_snapshots, public.projection_snapshot_rows, public.nfl_weekly_actuals TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('111_projection_snapshots', 'projection_snapshots / projection_snapshot_rows / nfl_weekly_actuals: every outside projection before the games + real stat lines after (prediction model stage 1)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
