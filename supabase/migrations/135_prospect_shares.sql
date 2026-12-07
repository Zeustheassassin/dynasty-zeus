-- ============================================================
-- DynastyZeus — Migration 135
-- Run in the Supabase SQL editor after migration 134. The code that uses it
-- can deploy first: until this runs, a WR's "Share player page" button stays
-- off ("needs migration 135") and /player links answer "Player page not
-- found".
-- ============================================================
-- prospect_shares: a public, read-only link to one WR's route charts and his
-- success rate against each coverage (the user, 2026-12-07: "a player page ...
-- to share with friends easily so they can get an overview on the player", on
-- a mock-up they approved).
--
-- One row per user per prospect. `token` is the link (/player/{token}), 32
-- random hex characters from gen_random_uuid(), so a link can't be guessed.
-- `report` is his page as the app worked it out (lib/scouting/sharedPlayer.ts:
-- name, school, routes by route and by coverage with their counts, colours and
-- percentiles), written by the owner's Scouting hub when the link is made and
-- again whenever Scouting is open and his numbers changed. A snapshot, not a
-- live read, like the shared Big Board (105): the colours and percentiles
-- compare him with every charted WR, which the server couldn't rebuild the
-- same way. No notes, tags, grades, scores or ids go in.
--
-- Owner-only RLS on the table. Anyone with a link reads it through
-- get_shared_prospect(token), SECURITY DEFINER, which returns that one row's
-- report and updated_at and nothing else (never the user id or the prospect
-- id). save_prospect_share(prospect, report) creates or replaces the caller's
-- row for one of THEIR prospects and returns its token (SECURITY INVOKER, so
-- RLS applies; the token never changes, so a link already sent keeps working).
-- Deleting the prospect deletes his link (ON DELETE CASCADE).
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION,
-- explicit grants, RLS + policy, ledger row. No DROP, DELETE or TRUNCATE.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.prospect_shares (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  prospect_id uuid        NOT NULL REFERENCES public.prospects (id) ON DELETE CASCADE,
  token       text        NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '')
                          CHECK (token ~ '^[0-9a-f]{32}$'),
  report      jsonb       NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, prospect_id)
);

COMMENT ON TABLE public.prospect_shares IS
  'Public read-only player pages, one per user per prospect: /player/{token}. report = his route charts and success vs coverage as of the owner''s last Scouting visit (lib/scouting/sharedPlayer.ts).';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prospect_shares TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.prospect_shares TO service_role;

ALTER TABLE public.prospect_shares ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'prospect_shares' AND policyname = 'Users manage their own player shares'
  ) THEN
    CREATE POLICY "Users manage their own player shares"
      ON public.prospect_shares
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- ── Save (owner) ────────────────────────────────────────────
-- Creates the caller's link for one of their prospects, or replaces its
-- report; returns the token.
CREATE OR REPLACE FUNCTION public.save_prospect_share(p_prospect_id uuid, p_report jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $fn$
DECLARE
  v_user  uuid := auth.uid();
  v_token text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_report IS NULL OR jsonb_typeof(p_report) <> 'object' THEN
    RAISE EXCEPTION 'expected a player report' USING ERRCODE = '22023';
  END IF;
  IF pg_column_size(p_report) > 100000 THEN
    RAISE EXCEPTION 'player report too large' USING ERRCODE = '22023';
  END IF;
  -- prospects is owner-only (RLS), so this sees the caller's own rows only.
  IF NOT EXISTS (SELECT 1 FROM public.prospects p WHERE p.id = p_prospect_id AND p.user_id = v_user) THEN
    RAISE EXCEPTION 'not your prospect' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.prospect_shares AS s (user_id, prospect_id, report, updated_at)
  VALUES (v_user, p_prospect_id, p_report, now())
  ON CONFLICT (user_id, prospect_id)
  DO UPDATE SET report = EXCLUDED.report, updated_at = now()
  RETURNING s.token INTO v_token;

  RETURN v_token;
END;
$fn$;

COMMENT ON FUNCTION public.save_prospect_share(uuid, jsonb) IS
  'Creates or replaces the caller''s shared player page for one of their prospects; returns the link token.';

REVOKE EXECUTE ON FUNCTION public.save_prospect_share(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_prospect_share(uuid, jsonb) TO authenticated, service_role;

-- ── Read (anyone with the link) ─────────────────────────────
-- SECURITY DEFINER so a signed-out visitor can read the one row the token
-- names. Returns no user id and no prospect id. A malformed token returns
-- nothing.
CREATE OR REPLACE FUNCTION public.get_shared_prospect(p_token text)
RETURNS TABLE (report jsonb, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT s.report, s.updated_at
  FROM public.prospect_shares s
  WHERE p_token ~ '^[0-9a-f]{32}$' AND s.token = p_token;
$fn$;

COMMENT ON FUNCTION public.get_shared_prospect(text) IS
  'One shared player page by its link token (report, updated_at), for the public /player page. No user id, no prospect id.';

REVOKE EXECUTE ON FUNCTION public.get_shared_prospect(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_prospect(text) TO anon, authenticated, service_role;

-- PostgREST picks up the new table and functions.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('135_prospect_shares', 'prospect_shares + save_prospect_share / get_shared_prospect (public per-player pages: route charts and success vs coverage)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
