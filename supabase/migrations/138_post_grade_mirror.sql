-- ============================================================
-- DynastyZeus — Migration 138
-- Run in the Supabase SQL editor after migration 137. Safe to run before or
-- after the code deploys: until this function exists, the Big Board's
-- mirrored Post grades show on the board but aren't saved (logged).
-- ============================================================
-- The post-draft grade mirrors Dynasty+ once a prospect is drafted (the
-- user, 2026-12-11; lib/scouting/prospectGrade.ts gradeFromDynastyPlus,
-- lib/scouting/postGradeMirror.ts). The Big Board writes the grades it
-- computes, many prospects in one call:
-- save_prospect_post_grades({ "<prospect id>": 87.3, ... }).
-- The same as save_prospect_pre_grades (098) for the other column: it doesn't
-- touch updated_at (the grade is derived, not an edit). Returns the rows
-- written.
--
-- SECURITY INVOKER: runs as the signed-in user, so prospects' owner-only RLS
-- applies, and it also filters on auth.uid(). Keys that aren't one of the
-- caller's prospects are skipped. Values that aren't numbers are skipped;
-- numbers are rounded to one decimal and held to the column's 1–100 CHECK
-- (migration 054).
--
-- Additive: one new function, explicit EXECUTE grants (anon and PUBLIC
-- revoked), ledger row. No DROP, DELETE, TRUNCATE or ALTER of anything that
-- exists.
-- ============================================================

CREATE OR REPLACE FUNCTION public.save_prospect_post_grades(p_grades jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $fn$
DECLARE
  v_user  uuid := auth.uid();
  v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_grades IS NULL OR jsonb_typeof(p_grades) <> 'object' THEN
    RAISE EXCEPTION 'expected an object of prospect id to grade' USING ERRCODE = '22023';
  END IF;

  UPDATE public.prospects p
  SET post_draft_grade = LEAST(100, GREATEST(1, round((s.value #>> '{}')::numeric, 1)))
  FROM jsonb_each(p_grades) AS s(key, value)
  WHERE p.id::text = s.key AND p.user_id = v_user AND jsonb_typeof(s.value) = 'number';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$fn$;

COMMENT ON FUNCTION public.save_prospect_post_grades(jsonb) IS
  'Writes many prospects'' post_draft_grade (the Big Board''s Dynasty+ mirror, once drafted) in one call: { prospect id: grade }. Returns the rows written.';

REVOKE EXECUTE ON FUNCTION public.save_prospect_post_grades(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_prospect_post_grades(jsonb) TO authenticated, service_role;

-- PostgREST picks up the new function.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('138_post_grade_mirror', 'save_prospect_post_grades (Post grade mirrors Dynasty+ once drafted)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
