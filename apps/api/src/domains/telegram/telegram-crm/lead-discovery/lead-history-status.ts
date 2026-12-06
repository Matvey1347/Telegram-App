export const HISTORY_RUNNING = 'RUNNING_FENCED';
export const HISTORY_PAUSING = 'PAUSING_FENCED';
export const HISTORY_ACTIVE = [HISTORY_RUNNING, HISTORY_PAUSING];
export const LEGACY_HISTORY_ACTIVE = ['RUNNING', 'PAUSING'];
export const HISTORY_RECOVERY_STATES = [
  ...HISTORY_ACTIVE,
  ...LEGACY_HISTORY_ACTIVE,
];

export function publicLeadHistoryStatus(status: string) {
  if (status === HISTORY_RUNNING) return 'RUNNING' as const;
  if (status === HISTORY_PAUSING) return 'PAUSING' as const;
  return status;
}
