import { Logger } from '@nestjs/common';

export const TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS = Symbol(
  'TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS',
);

/** Owner-approved digests of individual preview snapshots. An empty set admits no writes. */
export function telegramLegacyWithdrawalApprovals(environment = process.env) {
  const values =
    environment.TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS?.split(',') ?? [];
  const approvals = values.map((value) => value.trim()).filter(Boolean);
  if (approvals.some((approval) => !/^[a-f0-9]{64}$/.test(approval))) {
    Logger.warn(
      'Invalid TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS. Operator withdrawal is disabled.',
      'TelegramLegacyWithdrawalApprovals',
    );
    return new Set<string>();
  }
  return new Set(approvals);
}
