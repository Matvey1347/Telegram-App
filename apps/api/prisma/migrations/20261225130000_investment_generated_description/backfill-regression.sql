\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE "Transaction" (id text, description text);
CREATE TEMP TABLE "Investment" ("transactionId" text, notes text);
INSERT INTO "Transaction" VALUES
  ('empty', 'Investment from Anna'),
  ('null', 'Reinvestment withdrawn by Anna'),
  ('manual', 'Investment from Mary');
INSERT INTO "Investment" VALUES
  ('empty', ''), ('null', NULL), ('manual', 'Investment from Mary');
\ir migration.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM "Investment" WHERE "descriptionGenerated") <> 2
     OR NOT (SELECT "descriptionGenerated" FROM "Investment" WHERE "transactionId" = 'empty') THEN
    RAISE EXCEPTION 'backfill must mark generated descriptions with null or empty notes, but preserve manual notes';
  END IF;
END $$;
ROLLBACK;
