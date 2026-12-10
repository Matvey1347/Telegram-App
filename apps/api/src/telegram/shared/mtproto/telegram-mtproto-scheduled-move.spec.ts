import { Api, errors } from 'telegram';
import {
  MTPROTO_LATE_APPLY_MS,
  moveTelegramScheduledMessages,
  TelegramScheduledMoveRefused,
} from './telegram-mtproto-scheduled-move';

function transport(rights: { isCreator?: boolean; editMessages?: boolean }) {
  const invoke = jest.fn((request: unknown) => Promise.resolve(request));
  const close = jest.fn(() => Promise.resolve());
  const context = {
    createClient: () => Promise.resolve({ invoke }),
    closeClient: close,
    resolveStoredChannel: () =>
      Promise.resolve({
        peer: 'peer',
        channel: {
          isCreator: rights.isCreator ?? false,
          adminRights: { editMessages: rights.editMessages ?? false },
        },
      }),
  };
  const move = (options: { scheduledFrom?: Date; timeoutMs?: number } = {}) =>
    moveTelegramScheduledMessages(context as never, {
      apiId: '1',
      apiHash: 'h',
      session: 's',
      channel: { username: 'test' },
      messageIds: ['11', '12'],
      scheduleAt: new Date('2030-01-01T10:00:00.000Z'),
      scheduledFrom:
        options.scheduledFrom ?? new Date('2030-01-01T09:00:00.000Z'),
      timeoutMs: options.timeoutMs ?? 60_000,
    });
  return { invoke, close, move };
}

describe('moveTelegramScheduledMessages', () => {
  it('changes only the schedule date of every message, in place', async () => {
    const { invoke, close, move } = transport({ editMessages: true });

    await move();

    const requests = invoke.mock.calls.map(
      ([request]) => request as Api.messages.EditMessage,
    );
    expect(requests.map((request) => request.id)).toEqual([11, 12]);
    for (const request of requests) {
      expect(request).toBeInstanceOf(Api.messages.EditMessage);
      expect(request.scheduleDate).toBe(1893492000);
      // No content is resent: text, media and markup stay as scheduled.
      expect(request.message).toBeUndefined();
      expect(request.media).toBeUndefined();
    }
    expect(close).toHaveBeenCalled();
  });

  it('treats an unchanged message as already moved', async () => {
    const { invoke, move } = transport({ isCreator: true });
    invoke.mockRejectedValueOnce({ errorMessage: 'MESSAGE_NOT_MODIFIED' });

    await expect(move()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('reports a Telegram refusal as definite and stops', async () => {
    const { invoke, close, move } = transport({ isCreator: true });
    invoke.mockRejectedValueOnce(
      new errors.RPCError('MESSAGE_ID_INVALID', {} as never, 400),
    );

    await expect(move()).rejects.toThrow(TelegramScheduledMoveRefused);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalled();
  });

  it.each([
    ['a lost connection', new Error('socket closed')],
    [
      'a Telegram server error',
      new errors.RPCError('INTERNAL', {} as never, 500),
    ],
  ])('passes %s on as an unknown outcome', async (_, failure) => {
    const { invoke, move } = transport({ isCreator: true });
    invoke.mockRejectedValueOnce(failure);

    const error = await move().catch((caught: unknown) => caught);
    expect(error).toBe(failure);
    expect(error).not.toBeInstanceOf(TelegramScheduledMoveRefused);
  });

  it('refuses without editing when the account cannot edit messages', async () => {
    const { invoke, close, move } = transport({});

    await expect(move()).rejects.toThrow(TelegramScheduledMoveRefused);
    expect(invoke).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });

  it('ends at its deadline, closes the transport and sends nothing more', async () => {
    const { invoke, close, move } = transport({ isCreator: true });
    invoke.mockImplementationOnce(() => new Promise(() => undefined));

    const error = await move({ timeoutMs: 20 }).catch(
      (caught: unknown) => caught,
    );

    // The outcome of the edit in flight is unknown, never a refusal.
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TelegramScheduledMoveRefused);
    expect(close).toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('stops before an edit whose late effect could race the post', async () => {
    const { invoke, move } = transport({ isCreator: true });
    const soon = () => new Date(Date.now() + MTPROTO_LATE_APPLY_MS - 1_000);
    await expect(move({ scheduledFrom: soon() })).rejects.toThrow(
      TelegramScheduledMoveRefused,
    );
    expect(invoke).not.toHaveBeenCalled();

    // Rechecked before every edit, not only at admission.
    const later = Date.now() + MTPROTO_LATE_APPLY_MS + 60_000;
    const clock = jest.spyOn(Date, 'now');
    invoke.mockImplementationOnce((request: unknown) => {
      clock.mockReturnValue(later);
      return Promise.resolve(request);
    });
    await expect(
      move({ scheduledFrom: new Date(later + MTPROTO_LATE_APPLY_MS - 1_000) }),
    ).rejects.toThrow(TelegramScheduledMoveRefused);
    clock.mockRestore();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
