-- ============================================================
-- DynastyZeus — Migration 146
-- Run in the Supabase SQL editor after migration 145. The code can deploy
-- first: until this runs the Rechart button on a game says "Rechart needs
-- migration 146" and changes nothing; the charted date on each game shows
-- either way.
-- ============================================================
-- Rechart a game (the user, 2026-12-28: "add the ability to rechart a game ...
-- take some of my old 2025 RBs and rechart them using todays experience").
--
-- Deleting the game and logging it again would work for the scores, but it
-- throws away the old charting for good and, with the game's row, its PFF link
-- (and prospect_game_pff), its game context (scouting_game_context: the
-- weather and the play-by-play match), its tape source and its hurt / left
-- early marks. So a rechart keeps the game and moves only its plays:
--
--   1. public.scouting_game_recharts gets one row: the game as it was and
--      every play it had, whole rows as jsonb, by play table. Nothing reads
--      this table: it is the kept record of the earlier charting (scouting
--      data is never purged). The app can read and add rows, never change or
--      remove one.
--   2. The game's plays leave route_plays / rb_plays / qb_plays / te_plays, so
--      no score, sample, view or model counts the old charting beside the new.
--   3. The game is stamped: created_at = now (a game's era is read from it:
--      an imported game charted again counts as charted in the app, and its
--      plays are judged with today's), recharted_at = now, count_in_sample
--      back on (an in-app game always counts: 107's CHECK), and the import's
--      whole-game summary counts cleared (they stand in for the plays in
--      prospect_route_stats; the plays charted now are read instead). The
--      game as it was, summaries and dates included, is in step 1's row.
--
-- One all-or-nothing call, as the signed-in user (SECURITY INVOKER: the
-- owner-only RLS on every table applies). It refuses a game with no plays, and
-- stops, changing nothing, if the plays removed don't match the plays saved.
--
-- To put a game's earlier charting back (by hand, in the SQL editor; the game
-- must be empty first): insert each list back with
--   INSERT INTO public.rb_plays SELECT * FROM jsonb_populate_recordset(
--     NULL::public.rb_plays, (SELECT plays -> 'rb_plays' FROM public.scouting_game_recharts WHERE id = '<row id>'));
-- and set the game's created_at / count_in_sample / summary_* back from the
-- row's `game`.
--
-- Additive to what exists: one new nullable column, one new table, one new
-- function. No DROP or TRUNCATE. The only DELETE is inside the function, of
-- the plays it has just copied into the archive, when the user asks for it.
-- ============================================================

ALTER TABLE public.scouting_games ADD COLUMN IF NOT EXISTS recharted_at timestamptz;

COMMENT ON COLUMN public.scouting_games.recharted_at IS
  'When the game was last recharted (migration 146): its plays were moved to scouting_game_recharts and it was charted again from empty. NULL = never.';

CREATE TABLE IF NOT EXISTS public.scouting_game_recharts (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Kept when the game itself is deleted later: `game` still says which it was.
  game_id     uuid        REFERENCES public.scouting_games(id) ON DELETE SET NULL,
  prospect_id uuid        NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  -- The scouting_games row as it was before the rechart.
  game        jsonb       NOT NULL CHECK (jsonb_typeof(game) = 'object'),
  -- { "route_plays": [...], "rb_plays": [...], "qb_plays": [...], "te_plays": [...] }: whole rows, in the order saved.
  plays       jsonb       NOT NULL CHECK (jsonb_typeof(plays) = 'object'),
  play_count  integer     NOT NULL CHECK (play_count > 0),
  archived_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.scouting_game_recharts IS
  'The earlier charting of a recharted game (migration 146): the game as it was and every play it had, as jsonb. Read by nothing; kept forever.';

CREATE INDEX IF NOT EXISTS scouting_game_recharts_game_idx ON public.scouting_game_recharts (game_id);
CREATE INDEX IF NOT EXISTS scouting_game_recharts_prospect_idx ON public.scouting_game_recharts (prospect_id);

ALTER TABLE public.scouting_game_recharts ENABLE ROW LEVEL SECURITY;

-- Read and add only: no UPDATE or DELETE policy, so the app can't change or
-- remove a kept record.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'scouting_game_recharts'
      AND policyname = 'scouting_game_recharts_read'
  ) THEN
    CREATE POLICY "scouting_game_recharts_read" ON public.scouting_game_recharts FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'scouting_game_recharts'
      AND policyname = 'scouting_game_recharts_add'
  ) THEN
    CREATE POLICY "scouting_game_recharts_add" ON public.scouting_game_recharts FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Explicit grants: Supabase removes implicit default grants on new objects.
GRANT SELECT, INSERT ON public.scouting_game_recharts TO authenticated;
GRANT ALL            ON public.scouting_game_recharts TO service_role;

CREATE OR REPLACE FUNCTION public.rechart_scouting_game(p_game_id uuid)
RETURNS public.scouting_games
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $fn$
DECLARE
  v_user  uuid := auth.uid();
  v_game  public.scouting_games;
  v_plays jsonb;
  v_count integer;
  v_gone  integer := 0;
  v_n     integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_game FROM public.scouting_games
  WHERE id = p_game_id AND user_id = v_user
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'game not found' USING ERRCODE = 'P0002';
  END IF;

  v_plays := jsonb_build_object(
    'route_plays', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id) FROM public.route_plays p WHERE p.game_id = p_game_id), '[]'::jsonb),
    'rb_plays',    COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id) FROM public.rb_plays p    WHERE p.game_id = p_game_id), '[]'::jsonb),
    'qb_plays',    COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id) FROM public.qb_plays p    WHERE p.game_id = p_game_id), '[]'::jsonb),
    'te_plays',    COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id) FROM public.te_plays p    WHERE p.game_id = p_game_id), '[]'::jsonb)
  );
  v_count := jsonb_array_length(v_plays -> 'route_plays') + jsonb_array_length(v_plays -> 'rb_plays')
           + jsonb_array_length(v_plays -> 'qb_plays')    + jsonb_array_length(v_plays -> 'te_plays');
  IF v_count = 0 THEN
    RAISE EXCEPTION 'no plays to rechart' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.scouting_game_recharts (user_id, game_id, prospect_id, game, plays, play_count)
  VALUES (v_user, v_game.id, v_game.prospect_id, to_jsonb(v_game), v_plays, v_count);

  DELETE FROM public.route_plays WHERE game_id = p_game_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_gone := v_gone + v_n;
  DELETE FROM public.rb_plays WHERE game_id = p_game_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_gone := v_gone + v_n;
  DELETE FROM public.qb_plays WHERE game_id = p_game_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_gone := v_gone + v_n;
  DELETE FROM public.te_plays WHERE game_id = p_game_id;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_gone := v_gone + v_n;
  -- A play saved or removed in between (another tab): undo everything.
  IF v_gone <> v_count THEN
    RAISE EXCEPTION 'the game''s plays changed while recharting (% saved, % removed)', v_count, v_gone USING ERRCODE = '40001';
  END IF;

  UPDATE public.scouting_games
  SET created_at                = now(),
      recharted_at              = now(),
      count_in_sample           = true,
      summary_targets           = NULL,
      summary_catches           = NULL,
      summary_drops             = NULL,
      summary_contested         = NULL,
      summary_contested_catches = NULL
  WHERE id = p_game_id
  RETURNING * INTO v_game;

  RETURN v_game;
END;
$fn$;

COMMENT ON FUNCTION public.rechart_scouting_game(uuid) IS
  'Recharts a game in one all-or-nothing call: saves the game and its plays to scouting_game_recharts, removes the plays from the play tables, and stamps the game as created now (migration 146). Returns the game.';

REVOKE EXECUTE ON FUNCTION public.rechart_scouting_game(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rechart_scouting_game(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('146_rechart_game', 'rechart a game: its plays move to scouting_game_recharts (kept), the game stays and is stamped as created now')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
