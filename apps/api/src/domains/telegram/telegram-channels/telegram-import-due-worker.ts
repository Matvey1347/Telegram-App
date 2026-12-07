import { dueWakeDelay, type DbDueSample } from '../../../common/db-due-sample';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';

const ITEMS_PER_DRAIN = 8;
const MIN_WAKE_MS = 250;
const MIN_RECOVERY_MS = 2_000;
const MAX_RECOVERY_MS = 60_000;
const MAX_TIMER_MS = 2_147_483_647;

/** One timed wake on known persisted work, with separate recovery after a DB failure. */
export class TelegramImportDueWorker {
  private timer?: NodeJS.Timeout;
  private draining = false;
  private wakeRequested = false;
  private stopped = false;
  private recoveryDelay = MIN_RECOVERY_MS;
  private listening = false;
  private readonly onHandoff = () => this.wake();

  constructor(
    private readonly processNext: () => Promise<boolean>,
    private readonly nextDue: () => Promise<DbDueSample | Date | null>,
    private readonly reportUnavailable: () => void,
  ) {}

  stop() {
    this.stopped = true;
    if (this.listening)
      scheduledTaskWakeNotifier.off('rolling-handoff', this.onHandoff);
    this.listening = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  start() {
    if (this.stopped || this.listening) return;
    this.listening = true;
    scheduledTaskWakeNotifier.on('rolling-handoff', this.onHandoff);
    this.wake();
  }

  wake() {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.draining) {
      this.wakeRequested = true;
      return;
    }
    this.draining = true;
    void this.drain()
      .catch(() => {
        this.reportUnavailable();
        this.arm(this.recoveryDelay);
        this.recoveryDelay = Math.min(this.recoveryDelay * 2, MAX_RECOVERY_MS);
      })
      .finally(() => {
        this.draining = false;
        if (this.wakeRequested) {
          this.wakeRequested = false;
          this.wake();
        }
      });
  }

  private async drain() {
    for (let count = 0; count < ITEMS_PER_DRAIN && !this.stopped; count += 1) {
      if (!(await this.processNext())) break;
    }
    if (this.stopped) return;
    const earliest = await this.nextDue();
    this.recoveryDelay = MIN_RECOVERY_MS;
    if (earliest) this.arm(dueWakeDelay(earliest));
  }

  private arm(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.wake();
      },
      Math.min(MAX_TIMER_MS, Math.max(MIN_WAKE_MS, delay)),
    );
    this.timer.unref?.();
  }
}
