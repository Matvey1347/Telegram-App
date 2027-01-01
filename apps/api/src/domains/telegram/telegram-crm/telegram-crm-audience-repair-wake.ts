import { EventEmitter } from 'node:events';

const events = new EventEmitter();
const timers = new Map<number, NodeJS.Timeout>();

/** Wakes after the surrounding sales transaction has had time to commit. */
export function wakeAudienceRepairAfterCommit() {
  for (const delay of [6_000, 45_000]) {
    if (timers.has(delay)) continue;
    const timer = setTimeout(() => {
      timers.delete(delay);
      events.emit('wake');
    }, delay);
    timer.unref();
    timers.set(delay, timer);
  }
}

export function onAudienceRepairWake(listener: () => void) {
  events.on('wake', listener);
  return () => {
    events.off('wake', listener);
    if (!events.listenerCount('wake')) {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    }
  };
}
