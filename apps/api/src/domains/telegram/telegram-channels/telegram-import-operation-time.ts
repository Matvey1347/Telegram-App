import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const IMPORT_OPERATION_HISTORY_LIMIT = 20;
export const IMPORT_COMMAND_WINDOW_MS = 24 * 60 * 60_000;
export const IMPORT_COMMAND_FUTURE_SKEW_MS = 10 * 60_000;

export async function readTelegramImportClock(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now
  `;
  return row.now;
}

export function validateTelegramImportCommand(
  clientCommandId: string,
  now: Date,
  prefix:
    | 'TELEGRAM_DRAFT_IMPORT'
    | 'TELEGRAM_PUBLIC_CHANNEL_IMPORT'
    | 'TELEGRAM_PRIVATE_CHANNEL_IMPORT'
    | 'TELEGRAM_MIXED_CHANNEL_IMPORT'
    | 'TELEGRAM_INVITE_LINK'
    | 'TELEGRAM_LOCAL_RESCHEDULE'
    | 'TELEGRAM_NATIVE_RESCHEDULE'
    | 'TELEGRAM_RESCHEDULE_BATCH'
    | 'LEAD_REFRESH'
    | 'CRM_SCHEDULE_SYNC',
) {
  const label = {
    TELEGRAM_DRAFT_IMPORT: 'Draft import',
    TELEGRAM_PUBLIC_CHANNEL_IMPORT: 'Channel import',
    TELEGRAM_PRIVATE_CHANNEL_IMPORT: 'Channel import',
    TELEGRAM_MIXED_CHANNEL_IMPORT: 'Channel import',
    TELEGRAM_INVITE_LINK: 'Invite link',
    TELEGRAM_LOCAL_RESCHEDULE: 'Reschedule',
    TELEGRAM_NATIVE_RESCHEDULE: 'Reschedule',
    TELEGRAM_RESCHEDULE_BATCH: 'Reschedule batch',
    LEAD_REFRESH: 'Lead source refresh',
    CRM_SCHEDULE_SYNC: 'CRM schedule synchronization',
  }[prefix];
  const timestamp = /^(\d{13}):[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.exec(
    clientCommandId,
  )?.[1];
  if (!timestamp)
    throw new BadRequestException({
      code: `${prefix}_COMMAND_INVALID`,
      message: `${label} command must contain a timestamp and UUID.`,
    });
  const age = now.getTime() - Number(timestamp);
  if (age > IMPORT_COMMAND_WINDOW_MS || age < -IMPORT_COMMAND_FUTURE_SKEW_MS)
    throw new BadRequestException({
      code: `${prefix}_COMMAND_EXPIRED`,
      message: `${label} command timestamp is outside the admission window.`,
    });
}

export function telegramImportPruneBefore(now: Date) {
  // Keep command evidence until the same ID would be too old for admission,
  // including every clock-skew allowance given on first acceptance.
  return new Date(
    now.getTime() - IMPORT_COMMAND_WINDOW_MS - IMPORT_COMMAND_FUTURE_SKEW_MS,
  );
}
