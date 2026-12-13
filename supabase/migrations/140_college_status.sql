-- ============================================================
-- DynastyZeus — Migration 140
-- Run in the Supabase SQL editor after migration 139. The code that uses it
-- can deploy first: until this runs nothing is read from the transfer portal,
-- no status can be saved (Scouting → College status and Due now both say so),
-- and every list, board and page works as it does today.
-- ============================================================
-- Declared / Returning / Transferred (stage W2 of the 2026-12-12 plan): a
-- status for each prospect with the day it was announced and, for a transfer,
-- the school he left and the one he is going to. Set by hand, or filled from
-- CollegeFootballData's transfer portal list when a row is surely him
-- (lib/scouting/collegeStatus.ts).
--
-- 1. prospects.college_status (jsonb):
--      { "status": { "status": "declared" | "returning" | "transferred",
--                    "cycle":  2027,          -- the offseason it belongs to
--                    "on":     "2026-12-05",  -- the day, or null
--                    "to":     "Texas",       -- transferred: new school, or null
--                    "from":   "Baylor",      -- transferred: the school he left
--                    "by":     "user" | "portal",
--                    "key":    "<the portal row it came from>" },
--        "not": [ "<portal rows the user said aren't him>" ] }
--    Either part can be there without the other; null = nothing saved.
--
-- 2. save_prospect_college_status(p_status) writes many prospects' value in
--    one all-or-nothing call: { "<prospect id>": { ... } | null }. Every id
--    must be one of the user's prospects. SECURITY INVOKER, so the existing
--    owner-only RLS on prospects applies; updated_at is left alone (like the
--    Sleeper link and the consensus ranks, it's matched data as often as an
--    edit).
--
-- 3. cfd_transfer_portal: a season's portal list from CFD /player/portal, the
--    QB / RB / WR / TE / ATH rows only, one a player (season + name + school
--    left + position). Same shape and access as the other cfd_* caches
--    (migrations 065, 090): public data, any signed-in user reads, adds and
--    refreshes; no delete. A row CFD no longer lists keeps an older
--    fetched_at and is not read. The season's fetch is recorded in
--    cfd_fetch_log under 'portal:<season>'.
--
-- Purely additive: ADD COLUMN IF NOT EXISTS (nullable, no default), a CHECK
-- added only when missing, CREATE OR REPLACE FUNCTION, CREATE TABLE IF NOT
-- EXISTS, policies created only when missing, explicit grants, ledger row.
-- The existing grants and RLS on prospects cover the new column. No DROP,
-- DELETE or TRUNCATE.
-- ============================================================

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS college_status jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'prospects_college_status_object'
      AND conrelid = 'public.prospects'::regclass
  ) THEN
    ALTER TABLE public.prospects
      ADD CONSTRAINT prospects_college_status_object
      CHECK (college_status IS NULL OR jsonb_typeof(college_status) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.prospects.college_status IS
  'Declared / Returning / Transferred (migration 140): { status: { status, cycle, on, to, from, by: user | portal, key }, not: [portal rows ruled out] } — lib/scouting/collegeStatus.ts.';

CREATE OR REPLACE FUNCTION public.save_prospect_college_status(p_status jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $fn$
DECLARE
  v_user  uuid := auth.uid();
  v_keys  integer;
  v_found integer;
  v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR jsonb_typeof(p_status) <> 'object' THEN
    RAISE EXCEPTION 'expected an object of prospect id to college status' USING ERRCODE = '22023';
  END IF;

  -- Each value null or an object; its status null or one of the three with a
  -- whole-number cycle; its "not" null or an array.
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_status) AS s(key, value)
    WHERE CASE
      WHEN jsonb_typeof(s.value) = 'null' THEN false
      WHEN jsonb_typeof(s.value) <> 'object' THEN true
      WHEN jsonb_typeof(COALESCE(s.value -> 'not', 'null'::jsonb)) NOT IN ('null', 'array') THEN true
      WHEN jsonb_typeof(COALESCE(s.value -> 'status', 'null'::jsonb)) = 'null' THEN false
      WHEN jsonb_typeof(s.value -> 'status') <> 'object' THEN true
      WHEN COALESCE(s.value -> 'status' ->> 'status', '') NOT IN ('declared', 'returning', 'transferred') THEN true
      WHEN COALESCE(s.value -> 'status' ->> 'cycle', '') !~ '^(20|21)[0-9]{2}$' THEN true
      WHEN COALESCE(s.value -> 'status' ->> 'on', '2000-01-01') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN true
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'each value must be null or { status: { status, cycle, on } or null, not: [...] }' USING ERRCODE = '22023';
  END IF;

  -- Every id must be one of the user's prospects.
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(p_status);
  SELECT count(*) INTO v_found
  FROM public.prospects p
  WHERE p.user_id = v_user AND p_status ? p.id::text;
  IF v_found <> v_keys THEN
    RAISE EXCEPTION 'a prospect in the list is not one of yours' USING ERRCODE = '22023';
  END IF;

  UPDATE public.prospects p
  SET college_status = CASE WHEN jsonb_typeof(p_status -> p.id::text) = 'object'
                            THEN p_status -> p.id::text
                            ELSE NULL END
  WHERE p.user_id = v_user AND p_status ? p.id::text;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$fn$;

COMMENT ON FUNCTION public.save_prospect_college_status(jsonb) IS
  'Writes many prospects'' Declared / Returning / Transferred status in one all-or-nothing call (migration 140): { prospect id: { status, not } | null }. Returns the rows written.';

REVOKE EXECUTE ON FUNCTION public.save_prospect_college_status(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_prospect_college_status(jsonb) TO authenticated, service_role;

-- ── The transfer portal list (shared CollegeFootballData cache) ──
CREATE TABLE IF NOT EXISTS public.cfd_transfer_portal (
  season        integer     NOT NULL CHECK (season BETWEEN 2000 AND 2100),
  player_key    text        NOT NULL,  -- name | school left | position, squashed
  first_name    text        NOT NULL,
  last_name     text        NOT NULL,
  position      text        NOT NULL,  -- QB, RB, WR, TE or ATH
  origin        text,
  destination   text,
  transfer_date timestamptz,
  eligibility   text,                  -- CFD's: Immediate, Withdrawn, TBD, PendingAppeal
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (season, player_key)
);

ALTER TABLE public.cfd_transfer_portal ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cfd_transfer_portal' AND policyname = 'cfd_transfer_portal_read') THEN
    CREATE POLICY cfd_transfer_portal_read ON public.cfd_transfer_portal FOR SELECT USING (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cfd_transfer_portal' AND policyname = 'cfd_transfer_portal_insert') THEN
    CREATE POLICY cfd_transfer_portal_insert ON public.cfd_transfer_portal FOR INSERT WITH CHECK (auth.role() = 'authenticated');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cfd_transfer_portal' AND policyname = 'cfd_transfer_portal_update') THEN
    CREATE POLICY cfd_transfer_portal_update ON public.cfd_transfer_portal FOR UPDATE USING (auth.role() = 'authenticated') WITH CHECK (auth.role() = 'authenticated');
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants on new objects).
-- No anon grant; no DELETE for users.
GRANT SELECT, INSERT, UPDATE ON public.cfd_transfer_portal TO authenticated;
GRANT ALL ON public.cfd_transfer_portal TO service_role;

COMMENT ON TABLE public.cfd_transfer_portal IS
  'A season''s transfer portal list from CollegeFootballData /player/portal (shared cache; QB / RB / WR / TE / ATH only), matched to each user''s prospects for the Transferred status (migration 140).';

-- PostgREST picks up the new column, the function and the table.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('140_college_status', 'prospects.college_status + save_prospect_college_status: Declared / Returning / Transferred with a date and a transfer''s schools; cfd_transfer_portal: the season''s portal list (shared CFD cache) the transfers are filled from')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
