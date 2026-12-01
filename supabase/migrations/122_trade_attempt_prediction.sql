-- ============================================================
-- DynastyZeus — Migration 122
-- Run in the Supabase SQL editor after migration 121. Until it runs, offers
-- are still logged as before: the app tries to save the prediction with the
-- offer, and when the column isn't there it saves the offer without it.
-- ============================================================
-- Stage 23 of the 2026-11-30 Trade Finder rework plan: the acceptance
-- model's chance of a yes, kept with every offer the user marks as sent.
--
--   trade_attempts.prediction   jsonb, null on rows from before this
--                               migration, on offers the user received and on
--                               completed trades logged from the Trade Log
--     v        the fit's date (lib/helpers/acceptance/models/acceptance.json)
--     p        the chance of a yes, 0–1
--     lo, hi   its range
--     x        the model's inputs as they stood (edge, best, tierUp,
--              onlyPicks, ask, dealt, qbRoom), so a later fit can use the
--              offer without rebuilding the league as it was that day
--     deals    completed trades with that owner before the offer
--     qbs      how many of the 32 most valuable QBs he held (null = unknown)
--
-- Nothing else changes: no new table, no new policy (the row's own policy
-- covers the column), no rows rewritten. Completed trades the Trade Log
-- button wrote before today keep source 'FINDER'; the app tells them apart
-- by their shape (lib/helpers/acceptance/offerLog.ts) and new ones are
-- written with source 'TRADE_LOG' (`source` is free text: no constraint to
-- change).
-- ============================================================

ALTER TABLE public.trade_attempts
  ADD COLUMN IF NOT EXISTS prediction jsonb;

COMMENT ON COLUMN public.trade_attempts.prediction IS
  'The acceptance model''s chance of a yes when the offer was marked as sent: {v, p, lo, hi, x, deals, qbs} (lib/helpers/acceptance/acceptanceModel.ts AcceptPrediction)';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('122_trade_attempt_prediction', 'trade_attempts.prediction: the acceptance model''s chance of a yes saved with each offer marked as sent (Finder rework stage 23)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
