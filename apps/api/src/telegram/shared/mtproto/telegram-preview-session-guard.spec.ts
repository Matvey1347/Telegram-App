import { StringSession } from 'telegram/sessions';
import {
  reservePreviewSession,
  checkPreviewSession,
} from './telegram-preview-session-guard';
import { createTelegramMtprotoSession } from './telegram-mtproto-session.factory';
import { TelegramClient } from 'telegram';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));

const session = (key: number, dc: number) =>
  `1${StringSession.encode(
    Buffer.concat([Buffer.from([dc, 0, 1, 97, 0, 80]), Buffer.alloc(256, key)]),
  )}`;

it('reserves an authorization key for previews, independent of the stored data center', async () => {
  await reservePreviewSession(session(1, 1));
  await expect(checkPreviewSession(session(1, 2), false)).rejects.toThrow(
    'account unavailable',
  );
  await expect(
    checkPreviewSession(session(1, 2), true),
  ).resolves.toBeUndefined();
  await expect(
    checkPreviewSession(session(2, 1), false),
  ).resolves.toBeUndefined();
  await expect(checkPreviewSession(session(2, 1), true)).rejects.toThrow(
    'account unavailable',
  );
  await expect(
    checkPreviewSession('new-session-not-yet-authorized', false),
  ).resolves.toBeUndefined();
});

it('rejects ordinary transport use of the reserved key before connecting', async () => {
  await reservePreviewSession(session(3, 1));
  await expect(
    createTelegramMtprotoSession({
      apiId: '1',
      apiHash: 'hash',
      session: session(3, 2),
    }),
  ).rejects.toThrow('account unavailable');
  expect(TelegramClient).not.toHaveBeenCalled();
});
