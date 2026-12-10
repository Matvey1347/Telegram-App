import { Api } from 'telegram';
import { TelegramMtprotoPublicationTransport } from './telegram-mtproto-publication-transport';

function transport(rights: { isCreator?: boolean; editMessages?: boolean }) {
  const invoke = jest.fn((request: unknown) => Promise.resolve(request));
  const close = jest.fn(() => Promise.resolve());
  const subject = new TelegramMtprotoPublicationTransport({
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
  } as never);
  const move = () =>
    subject.moveScheduledMessages({
      apiId: '1',
      apiHash: 'h',
      session: 's',
      channel: { username: 'test' },
      messageIds: ['11', '12'],
      scheduleAt: new Date('2030-01-01T10:00:00.000Z'),
    });
  return { invoke, close, move };
}

describe('moveScheduledMessages', () => {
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

  it('changes nothing without edit rights', async () => {
    const { invoke, close, move } = transport({});

    await expect(move()).rejects.toThrow('no longer has edit rights');
    expect(invoke).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });
});
