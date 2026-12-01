-- ============================================================
-- DynastyZeus — Migration 121
-- Run in the Supabase SQL editor after migration 120. Until it runs, the
-- Scouting Hub's Analysis → NFL report card says the migration is missing and
-- grades nothing; nothing else changes (the Big Board's saves don't need it).
-- ============================================================
-- Stage 18 of the 2026-11-29 prediction-model plan: the scouting report card,
-- each drafted class's board against what its players did in the NFL over
-- three seasons (the user's F25: a 3-year window, final grade after year 3).
--
-- 1. prospects.draft_record / draft_record_at: the board going into the NFL
--    draft, kept so a class is graded on what the board said then and not on
--    scores the models have moved since. A trigger writes it on every insert or
--    update of a prospect whose class's draft hasn't started yet (round 1, the
--    fourth Thursday of April at 8:00 pm ET; scouting_draft_start below), and
--    from round 1 on keeps the stored record whatever an update sends: frozen.
--    {ovr, pos_rank, pre, consensus, dynasty, plus, plus_projected, ae,
--     sample, weights, saved_at}: OVR and position rank, the Pre grade, the
--    consensus rank, and the Big Board's saved scores (board_scores, which
--    carry the AE Score from this stage on). draft_record_at moves only when
--    the record changes. A class drafted before this ran (2026) has none: the
--    report card reads its scores as they stand today and says so.
--    No re-record control, like the draft-day AE snapshot: to retake one,
--    disable the trigger for that update in the SQL editor.
--
-- 2. nfl_season_totals(p_season, p_keys): one season's regular-season totals
--    per player from nfl_weekly_actuals (Sleeper's weekly stat lines, migration
--    111, kept for every season): games played (gp > 0), the latest week's
--    position, the latest week saved for the season (last_week, the same on
--    every row), and the sum of each stat named in p_keys. The browser scores
--    them (default scoring) and ranks each position. ~650 rows a season
--    instead of ~8,000 weekly lines. SECURITY INVOKER: nfl_weekly_actuals'
--    own read policy (signed-in users) applies.
--
-- Purely additive: ADD COLUMN IF NOT EXISTS (nullable, no default), CREATE OR
-- REPLACE FUNCTION, a trigger created only when missing, explicit EXECUTE
-- grants (PUBLIC and anon revoked), ledger row. The existing grants and
-- owner-only RLS on prospects cover the new columns. No DROP, DELETE or
-- TRUNCATE; no existing row is changed (the trigger only fires on later
-- writes).
-- ============================================================

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS draft_record jsonb;
ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS draft_record_at timestamptz;

COMMENT ON COLUMN public.prospects.draft_record IS
  'The board going into the NFL draft (migration 121): OVR, position rank, Pre grade, consensus rank and the saved board scores, rewritten on every write until round 1 of his class''s draft, then frozen.';
COMMENT ON COLUMN public.prospects.draft_record_at IS
  'When draft_record last changed (migration 121).';

-- ── 1. When a class's draft starts ──────────────────────────
-- Round 1: the fourth Thursday of April, 8:00 pm Eastern (lib/helpers/draftClass.ts nflDraftStart).
CREATE OR REPLACE FUNCTION public.scouting_draft_start(p_year integer)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
  SELECT ((make_date(p_year, 4, 1) + ((4 - extract(isodow FROM make_date(p_year, 4, 1))::integer + 7) % 7) + 21)
          + time '20:00') AT TIME ZONE 'America/New_York';
$fn$;

COMMENT ON FUNCTION public.scouting_draft_start(integer) IS
  'Round 1 of the NFL draft in a year: the fourth Thursday of April, 8:00 pm ET (migration 121).';

REVOKE EXECUTE ON FUNCTION public.scouting_draft_start(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scouting_draft_start(integer) TO authenticated, service_role;

-- ── 2. The record and its freeze ────────────────────────────
CREATE OR REPLACE FUNCTION public.prospects_draft_record()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  v_record jsonb;
BEGIN
  IF NEW.draft_class_year IS NOT NULL AND now() < public.scouting_draft_start(NEW.draft_class_year) THEN
    v_record := jsonb_strip_nulls(jsonb_build_object(
      'ovr',            NEW.overall_rank,
      'pos_rank',       NEW.personal_rank,
      'pre',            NEW.pre_draft_grade,
      'consensus',      NEW.consensus_rank,
      'dynasty',        NEW.board_scores -> 'dynasty',
      'plus',           NEW.board_scores -> 'plus',
      'plus_projected', NEW.board_scores -> 'plus_projected',
      'ae',             NEW.board_scores -> 'ae',
      'sample',         NEW.board_scores -> 'sample',
      'weights',        NEW.board_scores -> 'weights',
      'saved_at',       NEW.board_scores -> 'saved_at'
    ));
    IF TG_OP = 'INSERT' THEN
      NEW.draft_record := v_record;
      NEW.draft_record_at := now();
    ELSIF v_record IS DISTINCT FROM OLD.draft_record THEN
      NEW.draft_record := v_record;
      NEW.draft_record_at := now();
    ELSE
      NEW.draft_record := OLD.draft_record;
      NEW.draft_record_at := OLD.draft_record_at;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- The class's draft has started: the record stays as it was.
    NEW.draft_record := OLD.draft_record;
    NEW.draft_record_at := OLD.draft_record_at;
  ELSE
    NEW.draft_record := NULL;
    NEW.draft_record_at := NULL;
  END IF;
  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.prospects_draft_record() IS
  'Keeps prospects.draft_record: rewritten until round 1 of his class''s draft, then frozen (migration 121).';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'prospects_draft_record' AND tgrelid = 'public.prospects'::regclass
  ) THEN
    CREATE TRIGGER prospects_draft_record
      BEFORE INSERT OR UPDATE ON public.prospects
      FOR EACH ROW EXECUTE FUNCTION public.prospects_draft_record();
  END IF;
END $$;

-- ── 3. A season's totals per player ─────────────────────────
CREATE OR REPLACE FUNCTION public.nfl_season_totals(p_season integer, p_keys text[])
-- "position" is quoted: it's a keyword, and unquoted it's a syntax error as an output column name here.
RETURNS TABLE (sleeper_id text, "position" text, games integer, last_week integer, stats jsonb)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $fn$
  WITH w AS (
    SELECT a.sleeper_id, a.position, a.week, a.stats
    FROM public.nfl_weekly_actuals a
    WHERE a.season = p_season
  ),
  players AS (
    SELECT w.sleeper_id,
           (array_agg(w.position ORDER BY w.week DESC))[1] AS position,
           count(*) FILTER (WHERE jsonb_typeof(w.stats -> 'gp') = 'number' AND (w.stats ->> 'gp')::numeric > 0)::integer AS games
    FROM w
    GROUP BY w.sleeper_id
  ),
  sums AS (
    SELECT k.sleeper_id, jsonb_object_agg(k.key, k.total) AS stats
    FROM (
      SELECT w.sleeper_id, e.key, sum((e.value #>> '{}')::numeric) AS total
      FROM w, jsonb_each(w.stats) AS e(key, value)
      WHERE e.key = ANY (p_keys) AND jsonb_typeof(e.value) = 'number'
      GROUP BY w.sleeper_id, e.key
    ) k
    GROUP BY k.sleeper_id
  )
  -- last_week: the latest week saved for the season (every player's row carries it).
  SELECT p.sleeper_id, p.position, p.games, (SELECT max(w.week) FROM w)::integer AS last_week,
         coalesce(s.stats, '{}'::jsonb) AS stats
  FROM players p
  LEFT JOIN sums s ON s.sleeper_id = p.sleeper_id
  WHERE p.games > 0;
$fn$;

COMMENT ON FUNCTION public.nfl_season_totals(integer, text[]) IS
  'One season''s totals per player from nfl_weekly_actuals: games played, latest position, the sum of each stat in p_keys (migration 121).';

REVOKE EXECUTE ON FUNCTION public.nfl_season_totals(integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nfl_season_totals(integer, text[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('121_scouting_report_card', 'prospects.draft_record (+ _at) frozen at round 1 by a trigger; nfl_season_totals(season, keys) for the scouting report card (prediction model stage 18)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
