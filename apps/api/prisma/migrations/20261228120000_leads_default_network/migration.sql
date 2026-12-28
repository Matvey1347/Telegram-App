-- The network a new lead deal starts from.
-- A nullable column with no default, index or foreign key: a catalogue-only change.
-- Every request reads "Workspace", so a busy table fails the deploy instead of queueing publications.
BEGIN;
SET LOCAL lock_timeout = '2s';

ALTER TABLE "Workspace" ADD COLUMN IF NOT EXISTS "defaultLeadsNetworkId" TEXT;

COMMIT;
