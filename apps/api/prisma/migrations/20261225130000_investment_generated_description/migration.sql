-- The server-written description of an investment without a note: recognized after a member rename.
ALTER TABLE "Investment" ADD COLUMN "descriptionGenerated" BOOLEAN NOT NULL DEFAULT false;
