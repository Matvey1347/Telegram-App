import { EventEmitter } from 'node:events';

const events = new EventEmitter();

/** Cheap admission check; the classifier performs the full interpretation. */
export function mayContainAudienceOffer(text: string | null | undefined) {
  return (
    !!text &&
    /\d/u.test(text) &&
    /(?:реклам|advertis|размещен|розміщ|канал)/iu.test(text)
  );
}

export function wakeAudienceMessages() {
  events.emit('wake');
}

export function onAudienceMessageWake(listener: () => void) {
  events.on('wake', listener);
  return () => events.off('wake', listener);
}
