-- The server-written description of an investment without a note: recognized after a member rename.
ALTER TABLE "Investment" ADD COLUMN "descriptionGenerated" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: an investment without a note has no description but the server's own text, because a
-- transaction edit always copies its description into the note. So the text alone identifies the rows
-- written before this column existed, whatever the member is called now.
UPDATE "Investment" AS i
SET "descriptionGenerated" = true
FROM "Transaction" AS t
WHERE t.id = i."transactionId"
  AND COALESCE(i.notes, '') = ''
  AND t.description ~ '^(Investment from|Reinvestment withdrawn by) .+$';
