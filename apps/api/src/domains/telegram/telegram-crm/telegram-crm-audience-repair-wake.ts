import { EventEmitter } from 'node:events';

const events = new EventEmitter();
const timers = new Map<number, NodeJS.Timeout>();
const pending = new Set<number>();

function arm(delay: number) {
  const timer = setTimeout(() => {
    timers.delete(delay);
    if (pending.delete(delay)) arm(delay);
    events.emit('wake');
  }, delay);
  timer.unref();
  timers.set(delay, timer);
}

/** Wakes after the surrounding sales transaction has had time to commit. */
export function wakeAudienceRepairAfterCommit() {
  for (const delay of [6_000, 45_000]) {
    if (timers.has(delay)) pending.add(delay);
    else arm(delay);
  }
}

export function onAudienceRepairWake(listener: () => void) {
  events.on('wake', listener);
  return () => {
    events.off('wake', listener);
    if (!events.listenerCount('wake')) {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      pending.clear();
    }
  };
}
