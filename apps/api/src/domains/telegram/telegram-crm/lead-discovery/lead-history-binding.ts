import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramLeadSource } from '@prisma/client';
import { createHash } from 'node:crypto';

export const leadHistoryBindingAccountSelect = {
  id: true,
  workspaceId: true,
  telegramUserId: true,
  status: true,
  isActive: true,
  crmSyncEnabled: true,
  apiId: true,
  apiHashEncrypted: true,
  apiHashIv: true,
  apiHashAuthTag: true,
  sessionEncrypted: true,
  sessionIv: true,
  sessionAuthTag: true,
} satisfies Prisma.TelegramUserAccountIntegrationSelect;

type BindingAccount = Prisma.TelegramUserAccountIntegrationGetPayload<{
  select: typeof leadHistoryBindingAccountSelect;
}>;
type BindingSource = Pick<
  TelegramLeadSource,
  | 'id'
  | 'workspaceId'
  | 'accountId'
  | 'channelId'
  | 'bindingRevision'
  | 'processingReference'
  | 'monitoringActorUserId'
>;
type BindingClient = Pick<
  Prisma.TransactionClient,
  'telegramUserAccountIntegration' | '$queryRaw'
>;

/** Stable non-secret digest. Do not use account.updatedAt: unrelated telemetry
 * changes it during a history run. The encrypted credential tuple is never
 * stored in the job, returned to a caller, or logged.
 */
export function leadHistoryBindingKey(
  source: BindingSource,
  account: BindingAccount,
) {
  if (
    !source.accountId ||
    !source.channelId ||
    account.id !== source.accountId ||
    account.workspaceId !== source.workspaceId ||
    !account.telegramUserId ||
    !account.sessionEncrypted ||
    !account.sessionIv ||
    !account.sessionAuthTag ||
    !account.isActive ||
    !account.crmSyncEnabled ||
    account.status !== 'connected'
  )
    throw new ConflictException('LEAD_HISTORY_ACCOUNT_IDENTITY_UNVERIFIED');
  return createHash('sha256')
    .update(
      JSON.stringify([
        'lead-history-binding-v1',
        source.workspaceId,
        source.id,
        source.bindingRevision,
        source.channelId,
        source.processingReference,
        source.monitoringActorUserId,
        account.id,
        account.telegramUserId,
        account.apiId,
        account.apiHashEncrypted,
        account.apiHashIv,
        account.apiHashAuthTag,
        account.sessionEncrypted,
        account.sessionIv,
        account.sessionAuthTag,
      ]),
    )
    .digest('hex');
}

export async function loadLeadHistoryBinding(
  db: BindingClient,
  source: BindingSource,
  lockAccount = false,
) {
  if (!source.accountId)
    throw new ConflictException('LEAD_HISTORY_SOURCE_CHANGED');
  if (lockAccount)
    await db.$queryRaw(Prisma.sql`
      SELECT id FROM "TelegramUserAccountIntegration"
      WHERE id=${source.accountId} AND "workspaceId"=${source.workspaceId}
      FOR UPDATE
    `);
  const account = await db.telegramUserAccountIntegration.findFirst({
    where: { id: source.accountId, workspaceId: source.workspaceId },
    select: leadHistoryBindingAccountSelect,
  });
  if (!account) throw new ConflictException('LEAD_HISTORY_SOURCE_CHANGED');
  return leadHistoryBindingKey(source, account);
}

export async function assertLeadHistoryBinding(
  db: BindingClient,
  source: BindingSource,
  expected: string,
  lockAccount = false,
) {
  if ((await loadLeadHistoryBinding(db, source, lockAccount)) !== expected)
    throw new ConflictException('LEAD_HISTORY_SOURCE_CHANGED');
}
