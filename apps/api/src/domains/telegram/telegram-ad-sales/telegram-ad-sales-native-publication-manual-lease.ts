import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

const busy = () =>
  new ConflictException(
    'Publication verification is in progress or its lease expired.',
  );
type Lease = { operationId: string; workspaceId: string; owner: string };

export async function claimManualPublicationRead(
  tx: Prisma.TransactionClient,
  operationId: string,
  workspaceId: string,
): Promise<Lease> {
  const owner = randomUUID();
  const changed = await tx.$executeRaw`
    UPDATE "TelegramAdSalePlacementNativeScheduleAck"
    SET "publicationCheckOwner"=NULL,
        "manualPublicationCheckOwner"=${owner},
        "manualPublicationCheckUntil"=(clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '120 seconds'
    WHERE "operationId"=${operationId}::uuid AND "workspaceId"=${workspaceId}
      AND "publicationVerifiedAt" IS NULL
      AND "bookedAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
      AND ("manualPublicationCheckUntil" IS NULL OR "manualPublicationCheckUntil" <= (clock_timestamp() AT TIME ZONE 'UTC'))
      AND ("publicationCheckOwner" IS NULL OR "publicationCheckDueAt" <= (clock_timestamp() AT TIME ZONE 'UTC'))
  `;
  if (changed !== 1) throw busy();
  return { operationId, workspaceId, owner };
}

export async function assertManualPublicationRead(
  tx: Prisma.TransactionClient,
  lease: Lease,
) {
  const [row] = await tx.$queryRaw<{ until: Date; now: Date }[]>`
    WITH locked AS MATERIALIZED (
      SELECT "manualPublicationCheckUntil" AS until FROM "TelegramAdSalePlacementNativeScheduleAck"
      WHERE "operationId"=${lease.operationId}::uuid AND "workspaceId"=${lease.workspaceId}
        AND "manualPublicationCheckOwner"=${lease.owner}
        AND "publicationVerifiedAt" IS NULL
      FOR UPDATE NOWAIT
    )
    SELECT until, clock_timestamp() AT TIME ZONE 'UTC' AS now FROM locked
  `;
  if (!row || row.until <= row.now) throw busy();
}

export async function releaseManualPublicationRead(
  tx: Prisma.TransactionClient,
  lease: Lease,
) {
  await tx.$executeRaw`
    UPDATE "TelegramAdSalePlacementNativeScheduleAck"
    SET "manualPublicationCheckOwner"=NULL, "manualPublicationCheckUntil"=NULL
    WHERE "operationId"=${lease.operationId}::uuid AND "workspaceId"=${lease.workspaceId}
      AND "manualPublicationCheckOwner"=${lease.owner}
  `;
}
