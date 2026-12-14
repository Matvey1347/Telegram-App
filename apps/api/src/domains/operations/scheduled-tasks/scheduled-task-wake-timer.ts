import { PrismaService } from '../../../prisma/prisma.service';

const MAX_TIMER_DELAY_MS = 2_147_483_647;
// Another instance's claim may be handed back before it expires (deploy
// overlap), and that signal does not cross processes: look again soon.
const FOREIGN_CLAIM_RECHECK_MS = 30_000;

export class ScheduledTaskWakeTimer {
  private timer?: NodeJS.Timeout;
  private recoveryTimer?: NodeJS.Timeout;
  private generation = 0;
  private scheduleGeneration = 0;
  private destroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly onWake: () => Promise<void>,
    private readonly onError: (error: unknown) => void,
    private readonly excludedConfigIds: () => string[] = () => [],
    private readonly taskKeys: () => string[] = () => [],
  ) {}

  destroy() {
    this.destroyed = true;
    this.scheduleGeneration += 1;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
  }

  async scheduleNext() {
    if (this.destroyed) return;
    // Keep the last known deadline armed while the database is unavailable
    // or a concurrent refresh is still resolving a newer schedule.
    const scheduleGeneration = ++this.scheduleGeneration;
    const now = new Date();
    const taskKeys = this.taskKeys();
    const [ready, claimed] = await Promise.all([
      this.prisma.scheduledTaskConfig.findFirst({
        where: {
          id: { notIn: this.excludedConfigIds() },
          taskKey: { in: taskKeys },
          enabled: true,
          nextScheduledRunAt: { not: null },
          OR: [
            { scheduledClaimOwner: null },
            { scheduledClaimExpiresAt: null },
            { scheduledClaimExpiresAt: { lte: now } },
          ],
        },
        orderBy: { nextScheduledRunAt: 'asc' },
        select: { nextScheduledRunAt: true },
      }),
      this.prisma.scheduledTaskConfig.findFirst({
        where: {
          id: { notIn: this.excludedConfigIds() },
          taskKey: { in: taskKeys },
          enabled: true,
          nextScheduledRunAt: { not: null },
          scheduledClaimOwner: { not: null },
          scheduledClaimExpiresAt: { gt: now },
        },
        orderBy: { scheduledClaimExpiresAt: 'asc' },
        select: {
          nextScheduledRunAt: true,
          scheduledClaimExpiresAt: true,
        },
      }),
    ]);
    if (scheduleGeneration !== this.scheduleGeneration || this.destroyed)
      return;
    const readyAt = ready?.nextScheduledRunAt ?? null;
    const claimedAt = claimed?.scheduledClaimExpiresAt
      ? new Date(
          Math.min(
            Math.max(
              claimed.nextScheduledRunAt?.getTime() ?? 0,
              claimed.scheduledClaimExpiresAt.getTime(),
            ),
            now.getTime() + FOREIGN_CLAIM_RECHECK_MS,
          ),
        )
      : null;
    const nextAt = earliest([readyAt, claimedAt]);
    if (nextAt) this.armAt(nextAt.getTime());
    else {
      this.generation += 1;
      if (this.timer) clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  armRecovery(delayMs: number, recover = this.onWake) {
    // An error must not replace a known publication deadline, and a normal
    // reschedule must not erase an outstanding recovery attempt.
    if (this.destroyed || this.recoveryTimer) return;
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = undefined;
      void recover().catch(this.onError);
    }, delayMs);
    this.recoveryTimer.unref?.();
  }

  private armAt(target: number) {
    this.replaceTimer(
      Math.min(Math.max(0, target - Date.now()), MAX_TIMER_DELAY_MS),
      () => {
        if (target > Date.now()) {
          this.armAt(target);
        } else {
          this.runWake();
        }
      },
    );
  }

  private replaceTimer(delay: number, callback: () => void) {
    if (this.timer) clearTimeout(this.timer);
    const generation = ++this.generation;
    this.timer = setTimeout(() => {
      if (generation !== this.generation) return;
      this.timer = undefined;
      callback();
    }, delay);
    this.timer.unref?.();
  }

  private runWake() {
    void this.onWake().catch(this.onError);
  }
}

function earliest(values: Array<Date | null | undefined>) {
  const candidates = values.filter((value): value is Date => Boolean(value));
  return candidates.length
    ? new Date(Math.min(...candidates.map((value) => value.getTime())))
    : null;
}
