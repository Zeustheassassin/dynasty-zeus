-- ============================================================
-- DynastyZeus — Migration 120
-- Run in the Supabase SQL editor after migration 119. Until it runs, the
-- projection-model cron skips its rest-of-season / next-season step and
-- says so in its response; the Projections Hub's two tabs say the table
-- isn't there; the Season Simulator keeps each player's newest weekly line
-- for the later weeks (stage 13). Nothing else changes.
-- ============================================================
-- Stage 14 of the 2026-11-29 prediction-model plan: the model's longer
-- views, saved once a morning by the projection-model cron.
--
--   projection_outlook_runs   one row per season × as-of week × kind
--     week      the week whose games were next when the save was made
--     kind      'ros'  rest of season: every game still ahead
--               'next' next season: per-game line and expected games
--     taken_at  the latest save for that week (each morning's save replaces
--               the week's earlier one; the last save of a week stays, so
--               the report card can later grade what the model said then)
--     info      what the run read and how long it took
--   projection_outlook_rows   one row per player of a save
--     taken_at  the save it belongs to: readers take the rows whose taken_at
--               equals the run's (a player who dropped out of a later save
--               of the same week keeps an older row, which is ignored)
--     data      kind 'ros':  {weeks: [{w, opp, p, st, mu}], played: {g, st}}
--                            (lib/projections/outlook.ts RosRow)
--               kind 'next': {age, games, st, base, baseGames, why}
--                            (NextSeasonRow)
--
-- Same access as the model's weekly saves (migration 113): signed-in users
-- read, service_role writes.
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.projection_outlook_runs (
  season    integer     NOT NULL CHECK (season BETWEEN 2000 AND 2100),
  week      integer     NOT NULL CHECK (week BETWEEN 0 AND 30),
  kind      text        NOT NULL CHECK (kind IN ('ros', 'next')),
  taken_at  timestamptz NOT NULL DEFAULT now(),
  info      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (season, week, kind)
);

CREATE TABLE IF NOT EXISTS public.projection_outlook_rows (
  season     integer     NOT NULL,
  week       integer     NOT NULL,
  kind       text        NOT NULL CHECK (kind IN ('ros', 'next')),
  gsis_id    text        NOT NULL,
  sleeper_id text,
  name       text,
  position   text        NOT NULL,
  team       text,
  taken_at   timestamptz NOT NULL,
  data       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (season, week, kind, gsis_id)
);
CREATE INDEX IF NOT EXISTS projection_outlook_rows_sleeper_idx ON public.projection_outlook_rows (sleeper_id) WHERE sleeper_id IS NOT NULL;

COMMENT ON TABLE public.projection_outlook_runs IS 'The projection model''s rest-of-season and next-season saves, one per season × as-of week × kind (migration 120).';
COMMENT ON TABLE public.projection_outlook_rows IS 'One player of a rest-of-season or next-season save; the rows whose taken_at equals the run''s are current (migration 120).';

ALTER TABLE public.projection_outlook_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projection_outlook_rows ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projection_outlook_runs', 'projection_outlook_rows']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_read') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (auth.role() = ''authenticated'')', t || '_read', t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON public.projection_outlook_runs, public.projection_outlook_rows TO authenticated;
GRANT ALL ON public.projection_outlook_runs, public.projection_outlook_rows TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('120_projection_outlook', 'projection_outlook_runs / projection_outlook_rows: the model''s rest-of-season and next-season saves, one per as-of week (prediction model stage 14)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
