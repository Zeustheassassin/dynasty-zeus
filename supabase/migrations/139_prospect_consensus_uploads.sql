-- ============================================================
-- DynastyZeus — Migration 139
-- Run in the Supabase SQL editor after migration 138. The code that uses it
-- can deploy first: until this runs a consensus upload saves as it does today
-- (migration 109's save_prospect_consensus) and the Consensus board panel says
-- the upload wasn't kept; Rising / Falling and "on the consensus, not on your
-- lists" stay empty.
-- ============================================================
-- prospect_consensus_uploads: every consensus big board upload, kept (stage W1
-- of the 2026-12-12 plan). Until now an upload replaced the class's ranks in
-- place (prospects.consensus_rank), so a prospect's rise or fall between two
-- uploads was gone the moment the second one saved.
--
-- One row per upload of one class:
--   uploaded_at  the same now() the upload stamps on prospects.consensus_at,
--                so the upload a prospect's rank came from can be told
--   file_name    the CSV's name; null for the row carried over below
--   file_key     a fingerprint of the file's rows: the same file saved again
--                (to fix a tick) replaces its earlier copy instead of adding
--                an upload nothing moved in
--   ranks        { prospect id: rank or null } for every QB / RB / WR / TE of
--                the user's in the class at the upload: null = checked, not on
--                the list; an id that isn't a key wasn't in the class then
--   rows         the list's QB / RB / WR / TE rows as read ([{ rank, name,
--                position, school, id? }], id = the prospect a row was saved
--                to): the names not on the user's lists, and the rank of a
--                prospect added later, come from these. Null for the row
--                carried over below.
--   other_rows   the list's other positions, kept so the file is whole; the
--                app doesn't read them
--
-- save_prospect_consensus_upload(p_class, p_ranks, p_rows, p_other_rows,
-- p_file_name, p_file_key) saves the ranks through save_prospect_consensus
-- (its checks, its all-or-nothing write) and keeps the upload in the same
-- transaction; returns { id, uploaded_at, replaced }. SECURITY INVOKER, so the
-- owner-only RLS on both tables applies.
--
-- Carried over: each class's upload now on the board (the newest
-- consensus_at per user and class, read off prospects) becomes the first kept
-- upload, ranks only, so the first upload after this already has one to move
-- against. Running this twice adds nothing.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, explicit grants, RLS + policy,
-- CREATE OR REPLACE FUNCTION, an INSERT ... ON CONFLICT DO NOTHING, ledger
-- row. No DROP, DELETE or TRUNCATE; prospects is read, not written.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.prospect_consensus_uploads (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  class_year  integer     NOT NULL CHECK (class_year BETWEEN 2000 AND 2100),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  file_name   text,
  file_key    text,
  ranks       jsonb       NOT NULL CHECK (jsonb_typeof(ranks) = 'object'),
  rows        jsonb       CHECK (rows IS NULL OR jsonb_typeof(rows) = 'array'),
  other_rows  jsonb       CHECK (other_rows IS NULL OR jsonb_typeof(other_rows) = 'array'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, class_year, uploaded_at)
);

COMMENT ON TABLE public.prospect_consensus_uploads IS
  'Every consensus big board upload, kept (migration 139): one row per upload of one class with each skill prospect''s rank that day (ranks) and the list''s QB / RB / WR / TE rows (rows). Read by Big Board → Consensus board for Rising / Falling and the names not on the user''s lists (lib/scouting/consensusHistory.ts).';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prospect_consensus_uploads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.prospect_consensus_uploads TO service_role;

ALTER TABLE public.prospect_consensus_uploads ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'prospect_consensus_uploads' AND policyname = 'Users manage their own consensus uploads'
  ) THEN
    CREATE POLICY "Users manage their own consensus uploads"
      ON public.prospect_consensus_uploads
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.save_prospect_consensus_upload(
  p_class      integer,
  p_ranks      jsonb,
  p_rows       jsonb,
  p_other_rows jsonb,
  p_file_name  text,
  p_file_key   text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $fn$
DECLARE
  v_user     uuid := auth.uid();
  v_at       timestamptz := now();
  v_ranks    jsonb;
  v_last_id  uuid;
  v_last_key text;
  v_id       uuid;
  v_replaced boolean := false;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 5000 THEN
    RAISE EXCEPTION 'expected the list''s QB / RB / WR / TE rows (at most 5000)' USING ERRCODE = '22023';
  END IF;
  IF p_other_rows IS NOT NULL AND (jsonb_typeof(p_other_rows) <> 'array' OR jsonb_array_length(p_other_rows) > 20000) THEN
    RAISE EXCEPTION 'expected the list''s other rows (at most 20000)' USING ERRCODE = '22023';
  END IF;

  -- The ranks, with migration 109's checks: the class year, each rank a whole
  -- number, every id the user's skill prospect in the class. It stamps now(),
  -- which is this transaction's start: the same value as v_at.
  PERFORM public.save_prospect_consensus(p_class, p_ranks);

  -- The class as that save left it: every skill prospect, his rank or null.
  SELECT coalesce(jsonb_object_agg(p.id::text, p.consensus_rank), '{}'::jsonb) INTO v_ranks
  FROM public.prospects p
  WHERE p.user_id = v_user AND p.draft_class_year = p_class
    AND p.position IN ('QB', 'RB', 'WR', 'TE');

  -- The same file as the class's newest kept upload: that copy takes the new
  -- ticks and time. Anything else is a new upload.
  SELECT u.id, u.file_key INTO v_last_id, v_last_key
  FROM public.prospect_consensus_uploads u
  WHERE u.user_id = v_user AND u.class_year = p_class
  ORDER BY u.uploaded_at DESC
  LIMIT 1;

  IF v_last_id IS NOT NULL AND p_file_key IS NOT NULL AND v_last_key = p_file_key THEN
    UPDATE public.prospect_consensus_uploads u
    SET uploaded_at = v_at,
        file_name   = left(p_file_name, 200),
        ranks       = v_ranks,
        rows        = p_rows,
        other_rows  = p_other_rows
    WHERE u.id = v_last_id;
    v_id := v_last_id;
    v_replaced := true;
  ELSE
    INSERT INTO public.prospect_consensus_uploads (user_id, class_year, uploaded_at, file_name, file_key, ranks, rows, other_rows)
    VALUES (v_user, p_class, v_at, left(p_file_name, 200), left(p_file_key, 100), v_ranks, p_rows, p_other_rows)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'uploaded_at', v_at, 'replaced', v_replaced);
END;
$fn$;

COMMENT ON FUNCTION public.save_prospect_consensus_upload(integer, jsonb, jsonb, jsonb, text, text) IS
  'Saves one class''s consensus big board ranks (save_prospect_consensus, migration 109) and keeps the upload in prospect_consensus_uploads in the same transaction (migration 139). The same file as the class''s newest kept upload replaces that copy. Returns { id, uploaded_at, replaced }.';

REVOKE EXECUTE ON FUNCTION public.save_prospect_consensus_upload(integer, jsonb, jsonb, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_prospect_consensus_upload(integer, jsonb, jsonb, jsonb, text, text) TO authenticated, service_role;

-- ── Carry over the upload now on the board ──
-- The newest consensus_at per user and class, and everyone it stamped (a
-- prospect moved to another class since keeps the stamp, so he is counted in
-- the class he was in that day).
INSERT INTO public.prospect_consensus_uploads (user_id, class_year, uploaded_at, ranks)
SELECT p.user_id, p.consensus_class, p.consensus_at, jsonb_object_agg(p.id::text, p.consensus_rank)
FROM public.prospects p
JOIN (
  SELECT user_id, consensus_class, max(consensus_at) AS newest
  FROM public.prospects
  WHERE consensus_at IS NOT NULL AND consensus_class IS NOT NULL
  GROUP BY user_id, consensus_class
) l ON l.user_id = p.user_id AND l.consensus_class = p.consensus_class AND l.newest = p.consensus_at
WHERE p.position IN ('QB', 'RB', 'WR', 'TE')
GROUP BY p.user_id, p.consensus_class, p.consensus_at
ON CONFLICT (user_id, class_year, uploaded_at) DO NOTHING;

-- PostgREST picks up the new table and the function.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('139_prospect_consensus_uploads', 'prospect_consensus_uploads + save_prospect_consensus_upload: every consensus big board upload kept (ranks and the list''s skill rows), for Rising / Falling and the names not on the user''s lists; the upload on the board carried over as the first')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
