-- ============================================================
-- DynastyZeus — Migration 112
-- Run in the Supabase SQL editor after migration 111. The nfl-data cron
-- (app/api/cron/nfl-data) writes here; until this runs, the cron answers 500
-- and saves nothing. Nothing in the app reads these tables yet.
-- ============================================================
-- Stage 2 of the 2026-11-29 prediction-model plan: the data the projection
-- model reads, for the current season and the one before (older seasons stay
-- offline, in the training files). Regular season only (weeks 1–18). Teams in
-- Sleeper's spelling (LAR, not LA); game ids are nflverse's (2026_13_KC_LA).
--
--   nfl_games             schedule + Vegas lines (nflverse: spread_line > 0 =
--                         home favored), rest, roof / surface / temp / wind,
--                         head coaches, starting QBs, PFF / ESPN / PFR game ids
--   nfl_game_lines        the line once a day per game before kickoff (so a
--                         backtest can use the line as it stood)
--   nfl_player_ids        gsis id ↔ Sleeper / PFF / ESPN / PFR ids, from
--                         nflverse's weekly rosters
--   nfl_player_games      QB / RB / WR / TE / FB per game: stat line in Sleeper
--                         stat keys (scored with any league's rules by
--                         computeLeagueFpts), snaps, usage (targets, air yards,
--                         shares, EPA, red-zone / end-zone looks, designed runs
--                         vs scrambles)
--   nfl_team_games        per team per game: box score + play-by-play sums
--                         (pace, neutral pass rate vs expected, red zone, drives)
--   nfl_injury_reports    the weekly injury report + practice status, and a
--                         practice_log that grows as the daily runs see it change
--   nfl_depth_charts      ESPN's depth chart per team-week, the last snapshot
--                         before kickoff
--   nfl_pff_games         which PFF games were read, and when
--   nfl_pff_player_games  PFF's nine per-game reports per player (counts,
--                         grades, averages; rates left out)
--
-- Shared, not per-user (public data + PFF aggregates the app's PFF routes
-- already read). Read: signed-in users. Write: service_role only (the cron).
-- Purely additive: CREATE TABLE / INDEX IF NOT EXISTS, policies only when
-- missing, explicit GRANTs, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.nfl_games (
  game_id        text        PRIMARY KEY,
  season         integer     NOT NULL,
  week           integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  kickoff_at     timestamptz,
  away_team      text        NOT NULL,
  home_team      text        NOT NULL,
  away_score     integer,
  home_score     integer,
  neutral_site   boolean     NOT NULL DEFAULT false,
  away_rest      integer,
  home_rest      integer,
  spread_line    real,                                   -- > 0 = home favored
  total_line     real,
  away_moneyline integer,
  home_moneyline integer,
  div_game       boolean,
  roof           text,
  surface        text,
  temp           integer,                                -- °F, past outdoor games
  wind           integer,                                -- mph, past outdoor games
  away_qb_gsis   text,
  home_qb_gsis   text,
  away_qb_name   text,
  home_qb_name   text,
  away_coach     text,
  home_coach     text,
  referee        text,
  stadium_id     text,
  stadium        text,
  pff_game_id    integer,
  espn_game_id   text,
  pfr_game_id    text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nfl_games_season_week_idx ON public.nfl_games (season, week);

CREATE TABLE IF NOT EXISTS public.nfl_game_lines (
  game_id        text        NOT NULL,
  taken_on       date        NOT NULL,
  spread_line    real,
  total_line     real,
  away_moneyline integer,
  home_moneyline integer,
  taken_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, taken_on)
);

CREATE TABLE IF NOT EXISTS public.nfl_player_ids (
  gsis_id      text        PRIMARY KEY,
  sleeper_id   text,
  pff_id       integer,
  espn_id      text,
  pfr_id       text,
  name         text,
  position     text,
  team         text,
  birth_date   date,
  entry_year   integer,
  rookie_year  integer,
  draft_number integer,
  draft_club   text,
  last_season  integer,
  last_week    integer,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nfl_player_ids_sleeper_idx ON public.nfl_player_ids (sleeper_id) WHERE sleeper_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS nfl_player_ids_pff_idx ON public.nfl_player_ids (pff_id) WHERE pff_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.nfl_player_games (
  season        integer     NOT NULL,
  week          integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  gsis_id       text        NOT NULL,
  game_id       text,
  team          text,
  opponent      text,
  position      text        NOT NULL,
  name          text,
  sleeper_id    text,
  offense_snaps integer,
  offense_pct   real,
  st_snaps      integer,
  stats         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  usage         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, gsis_id)
);
CREATE INDEX IF NOT EXISTS nfl_player_games_sleeper_idx ON public.nfl_player_games (sleeper_id, season) WHERE sleeper_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS nfl_player_games_game_idx ON public.nfl_player_games (game_id);

CREATE TABLE IF NOT EXISTS public.nfl_team_games (
  game_id        text        NOT NULL,
  team           text        NOT NULL,
  season         integer     NOT NULL,
  week           integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  opponent       text        NOT NULL,
  is_home        boolean     NOT NULL,
  points_for     integer,
  points_against integer,
  box            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  pbp            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, team)
);
CREATE INDEX IF NOT EXISTS nfl_team_games_season_week_idx ON public.nfl_team_games (season, week);

CREATE TABLE IF NOT EXISTS public.nfl_injury_reports (
  season             integer     NOT NULL,
  week               integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  gsis_id            text        NOT NULL,
  team               text,
  position           text,
  name               text,
  sleeper_id         text,
  report_status      text,                               -- Out / Doubtful / Questionable / null
  report_primary     text,
  report_secondary   text,
  practice_status    text,
  practice_primary   text,
  practice_secondary text,
  practice_log       jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- [{on, practice, report}] as the daily runs saw it
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, gsis_id)
);
CREATE INDEX IF NOT EXISTS nfl_injury_reports_sleeper_idx ON public.nfl_injury_reports (sleeper_id, season) WHERE sleeper_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.nfl_depth_charts (
  season     integer     NOT NULL,
  week       integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  team       text        NOT NULL,
  taken_at   timestamptz,                                -- ESPN snapshot time
  chart      jsonb       NOT NULL,                       -- [{name, gsis, espn, group, pos, slot, rank}]
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, week, team)
);

CREATE TABLE IF NOT EXISTS public.nfl_pff_games (
  pff_game_id integer     PRIMARY KEY,
  season      integer     NOT NULL,
  week        integer     NOT NULL CHECK (week BETWEEN 1 AND 18),
  game_id     text,                                      -- nflverse's, when matched
  away_team   text,
  home_team   text,
  kickoff_at  timestamptz,
  fetched_at  timestamptz,                               -- null = not read yet
  final       boolean     NOT NULL DEFAULT false,        -- read 5+ days after kickoff
  reports     jsonb       NOT NULL DEFAULT '{}'::jsonb   -- rows per report on the last read
);
CREATE INDEX IF NOT EXISTS nfl_pff_games_season_week_idx ON public.nfl_pff_games (season, week);

CREATE TABLE IF NOT EXISTS public.nfl_pff_player_games (
  pff_game_id   integer NOT NULL,
  report        text    NOT NULL CHECK (report IN ('offense', 'receiving', 'receiving_scheme', 'rushing', 'passing', 'blocking', 'defense', 'coverage', 'coverage_scheme')),
  pff_player_id integer NOT NULL,
  season        integer NOT NULL,
  week          integer NOT NULL CHECK (week BETWEEN 1 AND 18),
  team          text,
  gsis_id       text,
  name          text,
  position      text,                                    -- PFF's spot that game (LWR, SLWR, TE-R, HB, LCB…)
  stats         jsonb   NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (pff_game_id, report, pff_player_id)
);
CREATE INDEX IF NOT EXISTS nfl_pff_player_games_season_week_idx ON public.nfl_pff_player_games (season, week, report);
CREATE INDEX IF NOT EXISTS nfl_pff_player_games_gsis_idx ON public.nfl_pff_player_games (gsis_id) WHERE gsis_id IS NOT NULL;

COMMENT ON TABLE public.nfl_games IS 'NFL regular-season schedule, Vegas lines, rest, weather, coaches (nflverse games; migration 112).';
COMMENT ON TABLE public.nfl_game_lines IS 'Each game''s line once a day before kickoff (migration 112).';
COMMENT ON TABLE public.nfl_player_ids IS 'gsis id ↔ Sleeper / PFF / ESPN / PFR ids from nflverse weekly rosters (migration 112).';
COMMENT ON TABLE public.nfl_player_games IS 'QB/RB/WR/TE/FB per game: Sleeper-key stat line, snaps, usage (nflverse; migration 112).';
COMMENT ON TABLE public.nfl_team_games IS 'Per team per game: box score + play-by-play sums (pace, PROE, red zone; migration 112).';
COMMENT ON TABLE public.nfl_injury_reports IS 'Weekly injury report + practice status, practice_log as seen daily (nflverse; migration 112).';
COMMENT ON TABLE public.nfl_depth_charts IS 'ESPN depth chart per team-week, last snapshot before kickoff (nflverse; migration 112).';
COMMENT ON TABLE public.nfl_pff_games IS 'PFF NFL games read for the model and when (migration 112).';
COMMENT ON TABLE public.nfl_pff_player_games IS 'PFF per-game reports per player: counts, grades, averages (migration 112).';

ALTER TABLE public.nfl_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_game_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_player_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_player_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_team_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_injury_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_depth_charts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_pff_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfl_pff_player_games ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['nfl_games', 'nfl_game_lines', 'nfl_player_ids', 'nfl_player_games', 'nfl_team_games',
                           'nfl_injury_reports', 'nfl_depth_charts', 'nfl_pff_games', 'nfl_pff_player_games']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_read') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (auth.role() = ''authenticated'')', t || '_read', t);
    END IF;
  END LOOP;
END $$;

GRANT SELECT ON public.nfl_games, public.nfl_game_lines, public.nfl_player_ids, public.nfl_player_games, public.nfl_team_games,
  public.nfl_injury_reports, public.nfl_depth_charts, public.nfl_pff_games, public.nfl_pff_player_games TO authenticated;
GRANT ALL ON public.nfl_games, public.nfl_game_lines, public.nfl_player_ids, public.nfl_player_games, public.nfl_team_games,
  public.nfl_injury_reports, public.nfl_depth_charts, public.nfl_pff_games, public.nfl_pff_player_games TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('112_nfl_model_data', 'nfl_games / nfl_game_lines / nfl_player_ids / nfl_player_games / nfl_team_games / nfl_injury_reports / nfl_depth_charts / nfl_pff_games / nfl_pff_player_games: the projection model''s NFL data, current + previous season (prediction model stage 2)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
