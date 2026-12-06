import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { railwayHandoffWindowMs } from '../config/deployment-config';
import { scheduledTaskWakeNotifier } from './scheduled-task-wake-notifier';

/** Only during replacement of a single Railway replica. Never steady-state polling. */
@Injectable()
export class RollingDeploymentHandoff implements OnApplicationShutdown {
  private started = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private endAt = 0;

  constructor() {}

  ready(windowMs = railwayHandoffWindowMs()) {
    if (this.started || this.stopped || !windowMs) return;
    this.started = true;
    this.endAt = Date.now() + windowMs;
    this.scan();
  }

  private scan() {
    if (this.stopped) return;
    scheduledTaskWakeNotifier.emit('rolling-handoff');
    const remaining = this.endAt - Date.now();
    if (remaining <= 0) return;
    this.timer = setTimeout(() => this.scan(), Math.min(2_000, remaining));
    this.timer.unref?.();
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
