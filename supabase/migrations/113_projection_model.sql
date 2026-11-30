-- ============================================================
-- DynastyZeus — Migration 113
-- Run in the Supabase SQL editor after migration 112. The projection-model
-- cron (app/api/cron/projection-model) writes here; until this runs, the cron
-- answers 500 and saves nothing, and the Projections Hub shows a "migration
-- 113 not applied" note.
-- ============================================================
-- Stage 6 of the 2026-11-29 prediction-model plan: the shadow run. The model
-- (stage 4 team layer + stage 5 player layer, lib/projections/models) is saved
-- on the same clock as the outside sources (migration 111), so the two can be
-- graded on the same games; the Projections Hub reads these tables.
--
--   projection_model_runs   one row per model save: season, week, label
--                           ('routine:2026-12-01' daily, 'pre_kickoff:<ISO>'
--                           5–65 min before each kickoff, 'retro' = a played
--                           week projected afterwards from the games before it,
--                           who played known), the model it ran, the inputs
--                           seen (team-games, players, ruled out, PFF read) and
--                           each offense's projected volume
--   projection_model_rows   one row per player per save: the stat line in
--                           Sleeper keys (+ Vegas where a line is posted, else
--                           the model alone), the model-alone line when Vegas
--                           was used, points with DEFAULT_SCORING (for sorting;
--                           leagues rescore the stats). A save holds only
--                           players whose game hadn't kicked off.
--   projection_model_reasons each player's reasons (plain-language lines) from
--                           the latest live save that had him: one row per
--                           player-week, rewritten by each save, so a played
--                           week keeps the reasons of his last save before
--                           kickoff (his final) without storing them per save
--   projection_week_finals  a finished week's final projection per player per
--                           source: the last save before HIS kickoff
--                           (lib/projections/snapshotFinals.ts) for sleeper /
--                           espn / fantasypros / numberfire / model /
--                           model_alone, and model_retro
--   projection_week_grades  per finished week: the graded rows (each player's
--                           real points and every source's final, scored with
--                           DEFAULT_SCORING) the hub builds report cards from,
--                           and when the finals and actuals behind them were read
--
-- Shared, not per-user (public projections, the model's output and real
-- stats). Read: signed-in users. Write: service_role only (the cron).
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- kind / source are plain text (no CHECK) so later stages can add values
-- (the "model + your calls" saves of stage 11) without a constraint change.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.projection_model_runs (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  season            integer     NOT NULL,
  week              integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  label             text        NOT NULL,
  kind              text        NOT NULL,                -- routine / pre_kickoff / retro
  taken_at          timestamptz NOT NULL DEFAULT now(),
  window_kickoff_at timestamptz,                         -- the kickoff a pre_kickoff save is for
  model             jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- {team: trainedOn, player: trainedOn, shareFit}
  inputs            jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- counts the run saw
  teams             jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- [{team, opponent, gameId, kickoffAt, vegas, values, alone}]
  UNIQUE (season, week, label)
);
CREATE INDEX IF NOT EXISTS projection_model_runs_season_week_idx ON public.projection_model_runs (season, week);

CREATE TABLE IF NOT EXISTS public.projection_model_rows (
  run_id      uuid        NOT NULL REFERENCES public.projection_model_runs (id) ON DELETE CASCADE,
  gsis_id     text        NOT NULL,
  sleeper_id  text,
  name        text,
  position    text        NOT NULL,
  team        text        NOT NULL,
  opponent    text,
  game_id     text,
  kickoff_at  timestamptz,
  tier        smallint,                                  -- 1 starter / 2 / 3 / 0 off the chart
  fpts        real,                                      -- DEFAULT_SCORING
  stats       jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- + Vegas where a line is posted, else the model alone
  stats_alone jsonb,                                     -- the model alone, when stats used Vegas
  vegas       boolean     NOT NULL DEFAULT false,
  pff_behind  boolean     NOT NULL DEFAULT false,        -- targets split without routes (PFF behind on his offense)
  PRIMARY KEY (run_id, gsis_id)
);
CREATE INDEX IF NOT EXISTS projection_model_rows_sleeper_idx ON public.projection_model_rows (sleeper_id) WHERE sleeper_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.projection_model_reasons (
  season     integer     NOT NULL,
  week       integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  gsis_id    text        NOT NULL,
  sleeper_id text,
  run_id     uuid        NOT NULL REFERENCES public.projection_model_runs (id) ON DELETE CASCADE,
  taken_at   timestamptz NOT NULL,
  reasons    jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- explainProjection's lines
  PRIMARY KEY (season, week, gsis_id)
);

CREATE TABLE IF NOT EXISTS public.projection_week_finals (
  season     integer     NOT NULL,
  week       integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  source     text        NOT NULL,                       -- sleeper / espn / fantasypros / numberfire / model / model_alone / model_retro
  sleeper_id text        NOT NULL,
  name       text,
  position   text        NOT NULL,
  team       text,
  fpts       real,                                       -- the source's own points (FantasyPros / numberFire enter the blend with it)
  stats      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  final_from text        NOT NULL,                       -- live / backfill / retro
  taken_at   timestamptz,
  PRIMARY KEY (season, week, source, sleeper_id)
);
CREATE INDEX IF NOT EXISTS projection_week_finals_player_idx ON public.projection_week_finals (sleeper_id, season);

CREATE TABLE IF NOT EXISTS public.projection_week_grades (
  season          integer     NOT NULL,
  week            integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  built_at        timestamptz NOT NULL DEFAULT now(),
  finals_built_at timestamptz,                           -- newest save (outside or model) the finals read
  actuals_at      timestamptz,                           -- newest nfl_weekly_actuals fetch the grade read
  counts          jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- per source: finals from a live save / the backfill / dropped
  rows            jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- [{id, name, pos, rookie, played, a, p: {source: pts}}]
  PRIMARY KEY (season, week)
);

COMMENT ON TABLE public.projection_model_runs IS 'One save of the projection model for a week: routine (daily), pre_kickoff, retro (migration 113).';
COMMENT ON TABLE public.projection_model_rows IS 'One player''s model projection in a save: Sleeper-key stat line (migration 113).';
COMMENT ON TABLE public.projection_model_reasons IS 'Each player-week''s reasons from the latest live model save that had him (migration 113).';
COMMENT ON TABLE public.projection_week_finals IS 'A finished week''s final projection per player per source, the last save before his kickoff (migration 113).';
COMMENT ON TABLE public.projection_week_grades IS 'Per finished week: real points and every source''s final points (DEFAULT_SCORING) for the report card (migration 113).';

ALTER TABLE public.projection_model_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_model_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_model_reasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_week_finals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_week_grades ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projection_model_runs', 'projection_model_rows', 'projection_model_reasons', 'projection_week_finals', 'projection_week_grades']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_read') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (auth.role() = ''authenticated'')', t || '_read', t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON public.projection_model_runs, public.projection_model_rows, public.projection_model_reasons, public.projection_week_finals,
  public.projection_week_grades TO authenticated;
GRANT ALL ON public.projection_model_runs, public.projection_model_rows, public.projection_model_reasons, public.projection_week_finals,
  public.projection_week_grades TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('113_projection_model', 'projection_model_runs / projection_model_rows / projection_model_reasons / projection_week_finals / projection_week_grades: the model saved before the games, each finished week''s finals and grades (prediction model stage 6)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
