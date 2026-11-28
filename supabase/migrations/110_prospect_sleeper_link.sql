-- ============================================================
-- DynastyZeus — Migration 110
-- Run in the Supabase SQL editor after migration 109, BEFORE the code that
-- uses it deploys: the Draft Hub's Rookie Big Board and live draft read
-- prospects.sleeper_id, and their load fails without it.
-- ============================================================
-- The Sleeper link (draft board sync stage 5; stage 7 of the 2026-11-27
-- positional value plan): which Sleeper player each prospect is, so the Draft
-- Hub finds him in Sleeper's drafts, FantasyCalc and ADP by id instead of by
-- name. Sleeper lists a class's rookies from about March, most of them on
-- draft weekend and more for weeks after, so the link re-checks itself each
-- time Scouting opens (lib/scouting/sleeperLink.ts): sure matches link
-- themselves, the rest wait for the user on Scouting → Sleeper Links.
--
--   sleeper_id    the Sleeper player id (digits); null = not linked
--   sleeper_link  how it was linked and what the user ruled out:
--                 { "by": "auto" | "user", "at": ISO time, "name": Sleeper's
--                   name for him then, "not": [ids the user said aren't him] }
--                 "not" can be there with no link.
--
-- save_prospect_sleeper_links(p_links) writes many prospects' pair in one
-- call: { "<prospect id>": { "sleeper_id": "13288" | null,
-- "sleeper_link": {...} | null } }. Every id must be one of the user's
-- prospects, or the whole call fails. SECURITY INVOKER, so the existing
-- owner-only RLS on prospects applies; updated_at is left alone (like the
-- board scores and the consensus ranks, it's matched data, not an edit).
--
-- Purely additive: ADD COLUMN IF NOT EXISTS (nullable, no default), CHECKs
-- added only when missing, CREATE OR REPLACE FUNCTION, explicit EXECUTE grants
-- (PUBLIC and anon revoked), ledger row. The existing grants and RLS on
-- prospects cover the new columns. No DROP, DELETE or TRUNCATE.
-- ============================================================

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS sleeper_id text;
ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS sleeper_link jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'prospects_sleeper_id_digits'
      AND conrelid = 'public.prospects'::regclass
  ) THEN
    ALTER TABLE public.prospects
      ADD CONSTRAINT prospects_sleeper_id_digits
      CHECK (sleeper_id IS NULL OR sleeper_id ~ '^[0-9]{1,12}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'prospects_sleeper_link_object'
      AND conrelid = 'public.prospects'::regclass
  ) THEN
    ALTER TABLE public.prospects
      ADD CONSTRAINT prospects_sleeper_link_object
      CHECK (sleeper_link IS NULL OR jsonb_typeof(sleeper_link) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.prospects.sleeper_id IS
  'The Sleeper player id he is (migration 110); the Draft Hub reads Sleeper drafts, FantasyCalc and ADP by it. Null = not linked.';
COMMENT ON COLUMN public.prospects.sleeper_link IS
  'How sleeper_id was set and what the user ruled out (migration 110): { by: auto | user, at, name, not: [ids] } — lib/scouting/sleeperLink.ts.';

CREATE OR REPLACE FUNCTION public.save_prospect_sleeper_links(p_links jsonb)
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
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'object' THEN
    RAISE EXCEPTION 'expected an object of prospect id to Sleeper link' USING ERRCODE = '22023';
  END IF;

  -- Each value an object; its sleeper_id null or a string of digits, its sleeper_link null or an object.
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_links) AS s(key, value)
    WHERE CASE
      WHEN jsonb_typeof(s.value) <> 'object' THEN true
      WHEN jsonb_typeof(COALESCE(s.value -> 'sleeper_id', 'null'::jsonb)) NOT IN ('null', 'string') THEN true
      WHEN jsonb_typeof(COALESCE(s.value -> 'sleeper_link', 'null'::jsonb)) NOT IN ('null', 'object') THEN true
      WHEN jsonb_typeof(COALESCE(s.value -> 'sleeper_id', 'null'::jsonb)) = 'string'
        AND (s.value ->> 'sleeper_id') !~ '^[0-9]{1,12}$' THEN true
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'each link must be { sleeper_id: digits or null, sleeper_link: object or null }' USING ERRCODE = '22023';
  END IF;

  -- Every id must be one of the user's prospects.
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(p_links);
  SELECT count(*) INTO v_found
  FROM public.prospects p
  WHERE p.user_id = v_user AND p_links ? p.id::text;
  IF v_found <> v_keys THEN
    RAISE EXCEPTION 'a linked prospect is not one of yours' USING ERRCODE = '22023';
  END IF;

  UPDATE public.prospects p
  SET sleeper_id   = p_links -> p.id::text ->> 'sleeper_id',
      sleeper_link = CASE WHEN jsonb_typeof(COALESCE(p_links -> p.id::text -> 'sleeper_link', 'null'::jsonb)) = 'object'
                          THEN p_links -> p.id::text -> 'sleeper_link'
                          ELSE NULL END
  WHERE p.user_id = v_user AND p_links ? p.id::text;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$fn$;

COMMENT ON FUNCTION public.save_prospect_sleeper_links(jsonb) IS
  'Writes many prospects'' Sleeper link in one all-or-nothing call (migration 110): { prospect id: { sleeper_id, sleeper_link } }. Returns the rows written.';

REVOKE EXECUTE ON FUNCTION public.save_prospect_sleeper_links(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_prospect_sleeper_links(jsonb) TO authenticated, service_role;

-- PostgREST picks up the new columns and the function.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('110_prospect_sleeper_link', 'prospects.sleeper_id / sleeper_link + save_prospect_sleeper_links: each prospect''s Sleeper player, for the Draft Hub')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
