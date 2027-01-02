import {
  createTelegramAiPostingRepeatGuard,
  readTelegramAiPostingRepeatGuard,
} from './telegram-ai-posting-repeat-guard';

const signature =
  '![📣](tg://emoji?id=1)  [Ментор | Саморозвиток](https://t.me/+invite)';
const signed = (text: string) => `${text}\n\n${signature}`;
const stock = [
  '🌸 Який запах повертає вас у дитинство? 🍎',
  '💬 Ви пішли посеред розмови, і я розгубився. Можемо повернутися до неї?',
  '🌱 У завданні є помилка. Це факт, а не доказ того, що ви неспроможні.',
  '💧 Дошкільня розлило воду на стіл. Що скажете натомість?\n\nОберіть реакцію:\n\n👍 — «Треба бути уважнішим»\n❤️ — «Буває, візьмімо ганчірку разом»',
  '📝 Ви дивитеся на список справ і бачите, що все не вміщується в день. Що оберете? Голосуйте.\n\n👍 — Зробити все\n❤️ — Перенести одну справу',
].map(signed);

describe('AI Posting repeat guard', () => {
  const guard = () => createTelegramAiPostingRepeatGuard(stock, signature);

  it.each([
    [
      'the same question with other emoji',
      '🍪 Який запах повертає вас у дитинство?',
    ],
    [
      'a question with a couple of words changed',
      '💬 Ви пішли посеред суперечки, і я розгубився. Можемо повернутися до розмови сьогодні?',
    ],
    [
      'a poll with other wording of one option',
      '💧 Дошкільня розлило воду на стіл. Що ви скажете натомість?\n\nОберіть реакцію:\n\n👍 — «Треба бути уважнішим»\n❤️ — «Буває, витремо разом»',
    ],
  ])('rejects %s', (_, text) => {
    expect(guard().repeats(signed(text))).toBe(true);
  });

  it.each([
    [
      'another question on the same topic',
      '🌸 Який смак нагадує вам про літо в бабусі?',
    ],
    [
      'another line built on the same phrase',
      '💬 Ви змінили план без мене, і я розгубився. Можемо обговорювати зміни разом?',
    ],
    [
      'another poll in the same format',
      '📝 Ви дивитеся на повідомлення й не знаєте, що відповісти. Що оберете? Голосуйте.\n\n👍 — Відповісти одразу\n❤️ — Узяти паузу',
    ],
  ])('keeps %s', (_, text) => {
    expect(guard().repeats(signed(text))).toBe(false);
  });

  it('does not take the shared signature for a repeat, in markup or as Telegram returns it', () => {
    const short = createTelegramAiPostingRepeatGuard(
      ['Тиша лікує.\n\n📣 Ментор | Саморозвиток'],
      signature,
    );
    expect(short.repeats(signed('Музика надихає.'))).toBe(false);
    expect(short.repeats(signed('🌿 Тиша лікує!'))).toBe(true);
  });

  it('ignores hashtags, also after the signature', () => {
    const tagged = createTelegramAiPostingRepeatGuard(
      [`${signed('Тиша лікує.')}\n\n#психологія #спокій`],
      signature,
    );
    expect(tagged.repeats(`${signed('Тиша лікує!')}\n\n#відпочинок`)).toBe(
      true,
    );
    expect(
      tagged.repeats(`${signed('Музика надихає.')}\n\n#психологія #спокій`),
    ).toBe(false);
  });

  it('lets one of two equal drafts of a batch through', () => {
    const batch = createTelegramAiPostingRepeatGuard([], signature);
    expect(batch.claim(signed('Яка пісня додає вам сил?'))).toBe(true);
    expect(batch.claim(signed('🎵 Яка пісня додає вам сил?'))).toBe(false);
  });

  it('reads a year of publications, the schedule and every draft of this channel only', async () => {
    const now = new Date('2027-01-02T12:00:00Z');
    const prisma = {
      telegramManagedPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ text: stock[0] }, { text: null }]),
      },
      telegramPost: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ text: stock[2], formattedText: null }]),
      },
    };
    const read = await readTelegramAiPostingRepeatGuard(
      prisma as never,
      'workspace',
      'channel',
      signature,
      now,
    );
    expect(read.repeats(signed('Який запах повертає вас у дитинство?'))).toBe(
      true,
    );
    expect(read.repeats(stock[2])).toBe(true);
    const since = new Date('2026-01-02T12:00:00Z');
    expect(prisma.telegramManagedPost.findMany.mock.calls[0][0].where).toEqual({
      workspaceId: 'workspace',
      telegramChannelId: 'channel',
      OR: [
        { status: { in: ['DRAFT', 'SCHEDULED', 'PUBLISHING'] } },
        {
          status: 'PUBLISHED',
          telegramPostId: null,
          publishedAt: { gte: since },
        },
      ],
    });
    expect(prisma.telegramPost.findMany.mock.calls[0][0].where).toEqual({
      workspaceId: 'workspace',
      telegramChannelId: 'channel',
      postDate: { gte: since },
    });
  });
});
