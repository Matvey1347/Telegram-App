import { Api, TelegramClient } from 'telegram';
import { TelegramCrmChatActionTransport } from './telegram-crm-chat-actions';

const peer = { telegramUserId: '42', telegramAccessHash: '1242' };
const video = new Api.Message({
  id: 10,
  peerId: new Api.PeerUser({ userId: 42 as never }),
  message: '',
  date: 1788000000,
  media: new Api.MessageMediaDocument({
    document: new Api.Document({
      id: 1 as never,
      accessHash: 2 as never,
      fileReference: Buffer.alloc(0),
      date: 1,
      dcId: 2,
      mimeType: 'video/mp4',
      size: 4 as never,
      attributes: [new Api.DocumentAttributeFilename({ fileName: 'a.mp4' })],
    }),
  }),
});

/** Streams stay in flight until released, like a slow Telegram transfer. */
function harness() {
  const releases: Array<() => void> = [];
  const running: Array<Promise<unknown>> = [];
  const uploads: Array<(reason: Error) => void> = [];
  const client = {
    getMessages: jest.fn().mockResolvedValue([video]),
    uploadFile: jest.fn(
      () => new Promise((_, reject) => void uploads.push(reject)),
    ),
  };
  const open = (accountId: string) =>
    new TelegramCrmChatActionTransport(
      client as unknown as TelegramClient,
      accountId,
    );
  const input = () => ({
    ...peer,
    telegramMessageId: 10,
    signal: new AbortController().signal,
  });
  const hold = async (accountId: string) => {
    let started!: () => void;
    const entered = new Promise<void>((resolve) => (started = resolve));
    const task = open(accountId).streamVideo(input(), () => {
      started();
      return new Promise<void>((resolve) => releases.push(resolve));
    });
    running.push(task);
    await Promise.race([entered, task]);
  };
  const release = async () => {
    releases.splice(0).forEach((done) => done());
    await Promise.all(running.splice(0));
  };
  const upload = (accountId: string) => {
    const task = open(accountId).sendMedia({
      ...peer,
      kind: 'FILE',
      data: Buffer.from('text'),
      fileName: 'a.txt',
      mimeType: 'text/plain',
      randomId: 1n,
    });
    task.catch(() => undefined);
    return task;
  };
  const failUploads = () =>
    uploads.splice(0).forEach((reject) => reject(new Error('UPLOAD_FAILED')));
  return { client, open, input, hold, release, upload, failUploads };
}

describe('Telegram CRM transfer limits', () => {
  it('counts slow video streams per account, not across the whole process', async () => {
    const { open, input, hold, release } = harness();
    await hold('account-a');
    await hold('account-a');
    // A reopened handle of the same account shares its limit.
    await expect(
      open('account-a').streamVideo(input(), () => Promise.resolve()),
    ).rejects.toThrow('CHAT_VIDEO_BUSY');
    await expect(hold('account-b')).resolves.toBeUndefined();
    await release();
    await expect(hold('account-a')).resolves.toBeUndefined();
    await release();
  });

  it('counts slow uploads per account and frees the slot after a failure', async () => {
    const { client, upload, failUploads } = harness();
    const first = upload('account-a');
    void upload('account-a');
    await expect(upload('account-a')).rejects.toThrow('CHAT_TRANSFER_BUSY');
    void upload('account-b');
    expect(client.uploadFile).toHaveBeenCalledTimes(3);
    failUploads();
    await expect(first).rejects.toThrow('UPLOAD_FAILED');
    void upload('account-a');
    expect(client.uploadFile).toHaveBeenCalledTimes(4);
    failUploads();
  });

  it('keeps a higher ceiling for all accounts together', async () => {
    const { open, input, hold, release } = harness();
    for (const account of ['a', 'b', 'c']) {
      await hold(account);
      await hold(account);
    }
    await expect(
      open('d').streamVideo(input(), () => Promise.resolve()),
    ).rejects.toThrow('CHAT_VIDEO_BUSY');
    await release();
  });
});
