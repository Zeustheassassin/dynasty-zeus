-- ============================================================
-- DynastyZeus — Migration 115
-- Run in the Supabase SQL editor after migration 114. Until it runs, the
-- nfl-data cron saves no forecasts (it logs "migration 115 not applied" and
-- goes on), the projection model uses each stadium's climate for every game,
-- and the Projections Hub's Play-callers tab shows the built-in table
-- read-only; everything else runs as before.
-- ============================================================
-- Stage 8 of the 2026-11-29 prediction-model plan: weather, backup-QB
-- profiles, play-callers, coach changes.
--
--   nfl_game_weather   one row per game whose weather reaches the field (no
--                      domes, no closed roofs): Open-Meteo's forecast for the
--                      game's window (kickoff hour + 3), refreshed by the
--                      nfl-data cron while the game is ≤ 8 days out and kept
--                      as it last stood before kickoff (what the model saw);
--                      games already played without a forecast get the
--                      archive's (source 'archive') for the retro runs.
--   nfl_play_callers   the user's corrections and confirmations of who calls
--                      each offense's plays (season, team, from_week). The
--                      built-in table (lib/projections/playCallers.ts) holds
--                      every season from 2018; a row here wins over it for the
--                      same season / team / from_week. caller '?' = unknown.
--
-- Shared, not per-user. nfl_game_weather: read by signed-in users, written by
-- service_role (the cron). nfl_play_callers: read and written by signed-in
-- users (a shared reference table the user keeps; updated_by records who),
-- read by the cron with service_role.
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.nfl_game_weather (
  game_id       text        PRIMARY KEY,               -- nflverse game id (nfl_games.game_id)
  season        integer     NOT NULL,
  week          integer     NOT NULL,
  stadium_id    text,
  kickoff_at    timestamptz,
  source        text        NOT NULL,                  -- forecast | archive
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  temp_f        real,
  wind_mph      real,
  gust_mph      real,
  precip_in     real,
  snow_in       real,
  precip_prob   real,                                  -- forecast: the wettest hour's chance of rain (%)
  weather_code  integer
);
CREATE INDEX IF NOT EXISTS nfl_game_weather_week_idx ON public.nfl_game_weather (season, week);

CREATE TABLE IF NOT EXISTS public.nfl_play_callers (
  season      integer     NOT NULL,
  team        text        NOT NULL,                    -- Sleeper spelling (LAR, LV)
  from_week   integer     NOT NULL DEFAULT 1 CHECK (from_week BETWEEN 1 AND 18),
  caller      text        NOT NULL,                    -- '?' = unknown
  role        text        NOT NULL DEFAULT 'OC',       -- HC | OC | other
  mentor      text,
  note        text,
  updated_by  uuid        DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, team, from_week)
);

COMMENT ON TABLE public.nfl_game_weather IS 'Game weather the projection model reads: the last Open-Meteo forecast before kickoff, or the archive for games played without one (migration 115).';
COMMENT ON TABLE public.nfl_play_callers IS 'The user''s corrections of who calls each offense''s plays; wins over lib/projections/playCallers.ts (migration 115).';

ALTER TABLE public.nfl_game_weather ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_play_callers ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_game_weather' AND policyname = 'nfl_game_weather_read') THEN
    CREATE POLICY nfl_game_weather_read ON public.nfl_game_weather FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_play_callers' AND policyname = 'nfl_play_callers_read') THEN
    CREATE POLICY nfl_play_callers_read ON public.nfl_play_callers FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_play_callers' AND policyname = 'nfl_play_callers_insert') THEN
    CREATE POLICY nfl_play_callers_insert ON public.nfl_play_callers FOR INSERT WITH CHECK (auth.role() = 'authenticated' AND updated_by = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_play_callers' AND policyname = 'nfl_play_callers_update') THEN
    CREATE POLICY nfl_play_callers_update ON public.nfl_play_callers FOR UPDATE USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated' AND updated_by = auth.uid());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'nfl_play_callers' AND policyname = 'nfl_play_callers_delete') THEN
    CREATE POLICY nfl_play_callers_delete ON public.nfl_play_callers FOR DELETE USING (auth.role() = 'authenticated');
  END IF;
END $$;

GRANT SELECT ON public.nfl_game_weather TO authenticated;
GRANT ALL ON public.nfl_game_weather TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.nfl_play_callers TO authenticated;
GRANT ALL ON public.nfl_play_callers TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('115_weather_and_play_callers', 'nfl_game_weather (forecast / archive per game) + nfl_play_callers (the user''s play-caller corrections; prediction model stage 8)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
