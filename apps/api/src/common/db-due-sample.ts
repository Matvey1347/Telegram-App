/** A due instant and the authoritative clock sampled by the same DB statement. */
export type DbDueSample = { dueAt: Date; dbNow: Date };

/** Timers use relative intervals, never compare an absolute DB instant to a
 * skewed application clock. A Date is a timer target already converted by the
 * caller (legacy adapters that already compute DB-relative delay). */
export function dueWakeDelay(target: DbDueSample | Date): number {
  return target instanceof Date
    ? target.getTime() - Date.now()
    : target.dueAt.getTime() - target.dbNow.getTime();
}
