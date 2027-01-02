import { EventEmitter } from 'node:events';

const events = new EventEmitter();
const timers = new Map<number, NodeJS.Timeout>();
const pending = new Set<number>();
export const wakeAudienceBackfill = () => events.emit('wake');

function arm(delay: number) {
  const timer = setTimeout(() => {
    timers.delete(delay);
    if (pending.delete(delay)) arm(delay);
    wakeAudienceBackfill();
  }, delay);
  timer.unref();
  timers.set(delay, timer);
}

export function wakeAudienceBackfillAfterCommit() {
  for (const delay of [6_000, 45_000]) {
    if (timers.has(delay)) pending.add(delay);
    else arm(delay);
  }
}

export function onAudienceBackfillWake(listener: () => void) {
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
