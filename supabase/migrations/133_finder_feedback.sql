-- ============================================================
-- DynastyZeus — Migration 133
-- Run in the Supabase SQL editor after migration 132. Safe before or after
-- the code deploys: until the table exists, an answer picked from a Finder
-- card's "Makes no sense" menu is kept on the device (the offer still leaves
-- the board) and saved the next time the Trade screen opens after this has
-- been run. The Trade screen says how many are waiting.
-- ============================================================
-- The user, 2026-12-04: "i want something added where its essentially a
-- this makes no sense for me or a makes no sense for them with options
-- under why so that the finder can learn from its mistakes".
--
--   finder_feedback   one row per offer the user called senseless
--     id                 made on the device, so a retried save is the same row
--     user_id            the account the row belongs to
--     league_id          the Sleeper league the offer was built in
--     partner_roster_id  the other owner's team in that league
--     offer_key          the offer's key on the board (tradeFingerprint)
--     reasons            what was picked (lib/helpers/generator/noSense.ts
--                        NoSenseAnswer[]): { side: 'me' | 'them' | 'overall',
--                        code, pos?: ['QB', ...], players?: [player ids] }
--     offer              the offer as it stood (FeedbackSnapshot): both
--                        teams' direction, every piece with its price, the
--                        chance, what it was worth to each team and, from a
--                        league's own board, each part of that number
--     created_at         when the answer was given
--
-- Written by the browser through the caller's own session
-- (hooks/useFinderFeedback.ts). Rows are the account's own (RLS). Nothing
-- in the app reads them back yet: they are read in bulk, offline, to find
-- which of the generator's checks let an offer through.
--
-- Purely additive: CREATE TABLE IF NOT EXISTS, a policy created only when
-- missing, explicit grants, ledger row. No DROP, DELETE or TRUNCATE.
--
-- Quick look (answers by reason):
--   SELECT r->>'side' AS side, r->>'code' AS reason, count(*) AS answers
--   FROM public.finder_feedback, jsonb_array_elements(reasons) AS r
--   GROUP BY 1, 2 ORDER BY 3 DESC;
-- ============================================================

CREATE TABLE IF NOT EXISTS public.finder_feedback (
  id                uuid        PRIMARY KEY,
  user_id           uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_id         text        NOT NULL,
  partner_roster_id integer     NOT NULL,
  offer_key         text        NOT NULL,
  reasons           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  offer             jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS finder_feedback_user_created_idx ON public.finder_feedback (user_id, created_at);

COMMENT ON TABLE public.finder_feedback IS
  'Offers the Trade Finder built that the user called senseless, with the reasons picked and the offer as it stood (lib/helpers/generator/noSense.ts). Read in bulk to find which of the generator''s checks let them through.';

ALTER TABLE public.finder_feedback ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'finder_feedback' AND policyname = 'finder_feedback_self'
  ) THEN
    CREATE POLICY "finder_feedback_self" ON public.finder_feedback
      FOR ALL TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

-- Explicit grants (Supabase removes implicit default grants, Oct 30 2026).
REVOKE ALL ON public.finder_feedback FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finder_feedback TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finder_feedback TO service_role;

-- PostgREST picks up the new table.
NOTIFY pgrst, 'reload schema';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('133_finder_feedback', 'finder_feedback (offers the Trade Finder built that the user called senseless: the reasons picked and the offer as it stood)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
