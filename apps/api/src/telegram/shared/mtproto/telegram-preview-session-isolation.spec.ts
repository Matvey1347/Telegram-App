import { Api, TelegramClient } from 'telegram';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));
jest.mock('telegram/sessions', () => ({ StringSession: jest.fn() }));

it('lets an operator withdraw through a separate session while an invite preview is pending', async () => {
  let answer!: (value: unknown) => void;
  const pendingResponse = new Promise((resolve) => {
    answer = resolve;
  });
  const physical = () => ({
    connect: jest.fn().mockResolvedValue(true),
    destroy: jest.fn().mockResolvedValue(undefined),
    invoke: jest.fn(),
  });
  const previewPhysical = physical();
  const withdrawalPhysical = physical();
  previewPhysical.invoke.mockReturnValue(pendingResponse);
  withdrawalPhysical.invoke.mockResolvedValue('deleted');
  jest
    .mocked(TelegramClient)
    .mockImplementationOnce(() => previewPhysical as never)
    .mockImplementationOnce(() => withdrawalPhysical as never);
  const config = (session: string) => ({
    apiId: '123',
    apiHash: 'hash',
    session,
  });
  const preview = await createTelegramMtprotoSession(
    config('preview-only-key'),
  );
  const pending = preview.invoke(
    new Api.messages.CheckChatInvite({ hash: 'synthetic' }),
  );
  const withdrawal = await createTelegramMtprotoSession(
    config('working-key'),
    AbortSignal.timeout(1000),
    true,
    'operator-withdrawal',
  );
  try {
    await expect(withdrawal.invoke({} as never)).resolves.toBe('deleted');
    expect(previewPhysical.destroy).not.toHaveBeenCalled();
  } finally {
    answer({});
    await pending;
    await closeTelegramMtprotoSession(preview);
    await closeTelegramMtprotoSession(withdrawal);
  }
});
