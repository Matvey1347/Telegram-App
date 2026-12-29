import { Api, type TelegramClient } from 'telegram';
import type { TelegramSendProgress } from './telegram-mtproto-send-rejection';

const publishes = (request: unknown) =>
  request instanceof Api.messages.SendMessage ||
  request instanceof Api.messages.SendMedia ||
  request instanceof Api.messages.SendMultiMedia;

/**
 * A view of the client for a post another sender can still take. The send
 * starts with the request that publishes, not with the media upload before it,
 * and a flood wait is refused at once instead of being slept through. Only
 * this view differs: the client may be shared, so its settings stay unchanged.
 */
export function handOverClient(
  client: TelegramClient,
  progress: TelegramSendProgress,
  beforePublish: () => void,
): TelegramClient {
  const view: TelegramClient = new Proxy(client, {
    get(target, key) {
      // Once a part is accepted no one else can continue: wait as usual.
      if (key === 'floodSleepThreshold' && !progress.accepted) return 0;
      const value: unknown = Reflect.get(target, key, target);
      if (key !== 'invoke') return value;
      return (...args: unknown[]) => {
        if (publishes(args[0])) {
          beforePublish();
          progress.started = true;
        }
        return Reflect.apply(
          value as (...input: unknown[]) => unknown,
          view,
          args,
        );
      };
    },
  });
  return view;
}
