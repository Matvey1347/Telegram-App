import { TelegramBotApiClient } from './telegram-bot-api.client';

describe('Telegram file download', () => {
  afterEach(() => jest.restoreAllMocks());

  const answer = (chunks: number) => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent === chunks) return controller.close();
          sent += 1;
          controller.enqueue(new Uint8Array(10).fill(sent));
        },
      },
      { highWaterMark: 0 },
    );
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));
    return () => sent;
  };

  it('returns the whole file within the limit', async () => {
    answer(3);
    const file = await new TelegramBotApiClient().downloadFile('t', 'a', 30);
    expect(file.bytes).toHaveLength(30);
    expect(file.bytes[29]).toBe(3);
  });

  it('stops reading a file of undeclared size at the limit', async () => {
    const sent = answer(1_000);
    await expect(
      new TelegramBotApiClient().downloadFile('t', 'a', 30),
    ).rejects.toThrow('exceeds the allowed size');
    expect(sent()).toBe(4);
  });
});
