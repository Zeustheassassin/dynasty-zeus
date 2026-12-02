-- ============================================================
-- DynastyZeus — Migration 123
-- Run in the Supabase SQL editor after migration 122. Nothing in the app
-- waits on it: until it runs, the app and the fit scripts keep telling
-- these rows apart by their shape (lib/helpers/acceptance/offerLog.ts
-- isTradeLogRow), exactly as they have since stage 23.
-- ============================================================
-- Stage 28a of the 2026-11-30 Trade Finder rework plan (the user's answer
-- of 2026-12-01 on the open call from stage 23).
--
-- Until 2026-12-01 the Trade Log's "Log in Attempted Trades" button wrote
-- every completed trade as source 'FINDER', sent by ME, ACCEPTED, with no
-- answer date, whoever had proposed it. Those 82 rows are completed
-- trades, not Finder offers that came back with a yes. This relabels them
-- to the source the button has written since (TRADE_LOG).
--
-- The rows are named by id (read on 2026-12-02, oldest first), not by
-- their shape, so the update touches exactly these and can be undone:
--
--   UPDATE public.trade_attempts SET source = 'FINDER'
--   WHERE source = 'TRADE_LOG' AND id IN (<the list below>);
--
-- The shape test is kept in the WHERE as a guard: a row that has been
-- edited since the list was read is left alone.
--
-- Not changed: initiated_by. Sleeper's record names the OTHER owner as the
-- proposer on about half of these, and it stays 'ME' here; nothing reads
-- it on a TRADE_LOG row (the owner book counts completed trades from the
-- league's trades, not from this table).
--
-- Also: the comment on trade_attempts.prediction now names the second
-- shape the column holds (an offer the user got keeps the received-offer
-- checker's verdict). No column, table, policy or grant changes.
-- ============================================================

UPDATE public.trade_attempts
SET source = 'TRADE_LOG'
WHERE source = 'FINDER'
  AND status = 'ACCEPTED'
  AND initiated_by = 'ME'
  AND resolved_at IS NULL
  AND id IN (
  '1169fc9b-a79d-4252-b5e6-882cac92705d',
  'e633746c-39da-42c7-a7cc-93f409ade947',
  'fdfdb94e-8e25-4809-acd1-7c42816d5bac',
  '4853d251-f51e-4a05-ae83-eb7fc7c642c0',
  '92452a09-b07b-4f8b-9cb1-69b7fbfeef67',
  '68eb4d4f-806e-484d-84f9-09c4319c4864',
  'b731fc7c-d3ac-4490-a82e-a806691b0b48',
  '5df2dbd8-d7dc-4052-8b64-22fcf95e67d3',
  '37af2674-0167-4460-816b-1143184b7ac8',
  '117af731-a3a2-49c6-aefd-90561099479c',
  '33402747-aa5c-46ad-ad20-31140f7393a2',
  '287c13b1-de37-41a2-8e1d-7d1650dc3638',
  'ba7ac278-104f-41c4-8670-16cb33591bde',
  '838085d2-6039-4853-acd6-31115897313d',
  '7bf9dc9f-c488-47d5-b1a2-0c439319ee23',
  'a9fa284c-a854-4a71-8045-00a0c1773fb1',
  '158352e2-e3db-4929-8cf6-25f296ab0846',
  '8d8a0e22-feb1-4588-9785-9356570b39c3',
  'b4eb4616-b362-40c2-97fb-24557509428d',
  '1519b74a-8659-465a-8785-f9eaad9f954f',
  '2d162ecd-9629-4b5f-a0c2-197066500120',
  '6d5ef569-053c-4fdc-974e-472a95887612',
  '5dc8cc01-1b53-4eee-a80d-12e2f2b57e6d',
  '9486edf6-9ee2-4096-a21e-755eff5136d2',
  'dbfd5ac3-d061-42bf-8635-a99b6caf929b',
  '06c30a0d-0a85-4583-ac2f-38b565b1e778',
  '04682c76-97db-4f6a-828d-2eeb1091f0bb',
  '9f6f31d5-0a8a-48a7-83dd-66104674ac54',
  '2add498b-0905-456a-875a-c0de8505ed20',
  'f4540238-8c70-47f2-8bed-17143ec7ec85',
  'b0b2f85a-51c0-4eed-8966-0a966fe8e4e1',
  'a09584fc-d496-43c4-8851-3b502e0d5b63',
  'cef369fb-fcdf-445c-a554-007ab297d0ab',
  '7e2ab75e-8de1-48da-8247-65fc8634c942',
  'fe905089-52ce-4f36-a699-51acea917040',
  'de5016ee-510e-4c3e-9089-c4e9b3a5ae04',
  '1070704d-03f9-43d7-92b8-9820870bc416',
  '52e26ca0-778e-4c53-a207-07b4481336ce',
  'a69c01b3-d830-4fad-828d-58005f4ad9ed',
  '6ffe3223-37e7-4403-9e7d-cbc88fadf95d',
  '8027ee61-f5c6-4feb-9886-2f67f900cf87',
  'b549fb5e-9bee-4b78-badf-6245a5eddd88',
  '5241acc7-1ae3-46dc-a0e0-cc6f74ce2ecd',
  '63cda9c4-2028-4f7b-b1d0-68b7bd0f36cd',
  'e8f34251-21f5-40d4-8800-7e5625edc7fa',
  '39ddbd14-31eb-4423-a2c7-2cb7cf25a29d',
  'abdc4be8-ab4e-4b9b-b538-06fd7d880169',
  '59d8a0be-919d-4b03-b5a5-0b46b9a37f9b',
  '082c5cab-2ad5-4204-86e8-2c22ede31bf0',
  '3decdcf3-1202-48f2-837a-bddfb3a97190',
  'ae910d0c-a389-42ea-9566-44a927dd9918',
  'e3b6ceb4-6797-4a76-b37b-b3e792605e30',
  '37527b54-1ee4-4601-b353-762edbfd6f2f',
  '35ac9848-3345-45ec-80b8-3d56e5d25d82',
  'b945766c-911d-4b42-8ea4-f0354c7a5df9',
  'fa269311-6e2e-444d-866d-f7d603d9ad04',
  '0036dead-cafa-4a38-bfce-7a4721e7c668',
  'd56a4e89-c6b1-467f-b8ab-4e4d6937589d',
  '18995e0e-22a5-4324-80f1-6f080cf2c948',
  'b7008484-7206-4dfb-9f4e-ddd0a95978b4',
  'f122f6f3-bf44-40c4-a6e6-1c6c296306f4',
  'fa6eff9a-bd65-45e8-a1ed-b84edb5c6908',
  '5e26d332-4e0f-492c-a03e-b96e2459a1d3',
  'ce5a6910-0786-4bcd-9b6e-aa1b43e4f9ce',
  '159cfd9e-7a50-481c-b809-9513263e6196',
  '2455d1ee-a602-40aa-bb85-b9a241f9175b',
  '464cf9ef-3997-47d9-9b74-147bd4b8831f',
  '4d5a1e24-397a-48a2-b775-da15710b5209',
  '243562e0-34a9-41c6-bbe3-c024644be443',
  'f0d8764d-9051-41f4-a639-2b1787a44fb7',
  '1895a834-cb71-4679-a02e-2175a134e0b1',
  '14e8ab4c-60af-44d6-82ca-900890702134',
  'd91efb73-372f-487d-a57f-d8e7b7ffc852',
  'ad75e874-1f40-4d48-87bf-4478bcd20e90',
  '452f7ab8-08d2-4bf1-84f8-260026996809',
  '6309aef8-bb4a-452a-a9ac-4d32e1bf2d63',
  'a5c009a4-d46a-4f68-b2cc-156e4db4ca51',
  '8b34ff06-8abb-4a4c-a77f-3c2d1c969eb9',
  'cbcdfea4-3ed3-4df0-ac7e-6d8c2795e5db',
  '56b91c0f-b5d8-45fa-8a4b-4dd5160908cb',
  '202c415b-c04e-4e4e-8140-787bb3255aec',
  '2e860b36-f968-457a-bd3d-fc3cc3ac5162'
);

COMMENT ON COLUMN public.trade_attempts.prediction IS
  'What the app said when the offer was logged. An offer the user sent: the acceptance model''s chance of a yes {v, p, lo, hi, x, deals, qbs} (lib/helpers/acceptance/acceptanceModel.ts AcceptPrediction). An offer the user got: the received-offer checker''s verdict {r: 1, v, kind, gain, bar, edge, line, theirs, chance, trips} (lib/helpers/generator/offerLoop.ts ReceivedVerdict)';

-- ── Record in the migration ledger (no-op if 037 not yet applied) ──
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'applied_migrations'
  ) THEN
    INSERT INTO public.applied_migrations (migration, note)
    VALUES ('123_trade_log_rows_relabel', 'trade_attempts: the 82 completed trades the Trade Log button wrote as accepted Finder offers before 2026-12-01 relabeled source TRADE_LOG, by id (Finder rework stage 28a)')
    ON CONFLICT (migration) DO NOTHING;
  END IF;
END $$;
