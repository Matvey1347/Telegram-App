import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';

const rubricName = 'Вибір за секунду · дві реакції';
const question = 'Що допомагає вам зібратися перед складною розмовою?';
const first = '❤️ — Вийти на коротку прогулянку';
const second = '👍 — Записати головну думку';
const body = [question, first, second].join('\n');
const ending = '[Прийом дня | Психологія](https://t.me/technique_example)';

function generate({
  text = body,
  review = () => true,
  name = rubricName,
  voteOptions = [] as string[],
  boldHeading = false,
}: {
  text?: string;
  review?: (prompt: string) => boolean;
  name?: string;
  voteOptions?: string[];
  boldHeading?: boolean;
} = {}) {
  const prisma = {
    $queryRaw: () => Promise.resolve([]),
    $executeRaw: () => Promise.resolve(0),
    telegramChannel: { findFirst: () => Promise.resolve(null) },
    telegramAiPostingSettings: {
      findFirst: () =>
        Promise.resolve({
          configuration: {
            language: 'uk',
            emojiPolicy: 'start',
            hashtags: 'disabled',
            boldHeading,
            ending,
            rubrics: [
              {
                id: 'choices',
                name,
                lengthIds: ['short'],
                description:
                  name === rubricName
                    ? 'Просте запитання та дві різні тематичні реакції на сусідніх рядках. Без заклику голосувати.'
                    : 'Запросіть читача проголосувати за один із двох варіантів.',
              },
            ],
            lengths: [{ id: 'short', minCharacters: 70, maxCharacters: 299 }],
          },
          configurationVersion: 4,
        }),
    },
    telegramAiPostingTestRun: {
      create: () => Promise.resolve({ id: 'run-1', version: 1 }),
      findMany: () => Promise.resolve([]),
      aggregate: () => Promise.resolve({ _sum: { requestedCount: 0 } }),
      update: () => Promise.resolve({}),
      updateMany: () => Promise.resolve({ count: 1 }),
    },
    telegramManagedPost: { findMany: () => Promise.resolve([]) },
  };
  const writerPrompts: string[] = [];
  const reviewerPrompts: string[] = [];
  const service = new TelegramAiPostingGeneratorService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: () => Promise.resolve('workspace-1'),
    } as never,
    {
      execute: ({ category, input }: { category: string; input: string }) => {
        let reply;
        if (category === 'TELEGRAM_POSTING_PLAN') {
          reply = { topics: [question] };
        } else if (category === 'TELEGRAM_POSTING_REVIEW') {
          reviewerPrompts.push(input);
          const approved = review(input);
          reply = {
            approved,
            reasons: approved
              ? []
              : ['The copy violates the requested reaction format.'],
          };
        } else {
          writerPrompts.push(input);
          reply = { title: question, text, voteOptions };
        }
        return Promise.resolve({
          operation: {
            category,
            model: 'test',
            status: 'SUCCEEDED',
            actualCost: '0',
            pricingStatus: 'PRICED',
          },
          result: { reply: JSON.stringify(reply) },
        });
      },
    } as never,
    {
      collect: () =>
        Promise.resolve({
          editorialProfile: { language: 'uk' },
          sourceContexts: [],
          existingPosts: [],
          history: [],
          imageCandidates: [],
          sourceRefs: [],
        }),
    } as never,
    {
      read: () => Promise.resolve({ schedule: null, hypotheses: [] }),
    } as never,
    {
      prepareChannelAvatar: () => Promise.resolve(null),
      resolve: () =>
        Promise.resolve({
          image: { url: 'https://media.example/notebook.jpg' },
          readiness: 'READY',
        }),
    } as never,
    { publishingCapabilitiesForChannel: async () => ({ captionLengthMax: 4096, source: { sourceType: 'MTPROTO', isPremium: true }, checkedAt: new Date().toISOString(), isFallback: false }) } as never,
  );
  return {
    result: service.generate('user-1', 'channel-1', 1),
    writerPrompts,
    reviewerPrompts,
  };
}

describe('AI Posting reaction rubrics', () => {
  it.each([false, true])(
    'preserves the plain question, paired reactions and exact footer (boldHeading: %s)',
    async (boldHeading) => {
      const { result, writerPrompts, reviewerPrompts } = generate({
        boldHeading,
        review: (prompt) =>
          !prompt.includes('unless the body asks the reader to vote'),
      });

      await expect(result).resolves.toMatchObject({
        generated: [{ text: `${body}\n\n${ending}` }],
        failures: [],
      });
      expect(writerPrompts[0]).toContain(
        'no voting invitation or call to action',
      );
      expect(writerPrompts[0]).not.toContain(
        'This rubric requires a request to vote',
      );
      expect(writerPrompts[0]).not.toContain('Return a short article headline');
      expect(reviewerPrompts).toEqual([
        expect.stringContaining(
          `Proposed authored post text (without configured ending or hashtags): ${body}`,
        ),
      ]);
      expect(reviewerPrompts[0]).toContain(
        'Reject any invitation to vote or other call to action',
      );
      expect(reviewerPrompts[0]).toContain(
        'mismatch between an emoji and its answer',
      );
    },
  );

  it.each([
    ['blank lines', [question, first, second].join('\n\n')],
    [
      'a voting invitation',
      [question, 'Проголосуйте за свій варіант.', first, second].join('\n'),
    ],
    ['a heading emoji', [`💡 ${question}`, first, second].join('\n')],
    [
      'a repeated reaction',
      [question, first, second.replace('👍', '❤️')].join('\n'),
    ],
    [
      'a repeated choice',
      [question, first, first.replace('❤️', '👍')].join('\n'),
    ],
    [
      'unpaired options',
      [question, 'Вийти на прогулянку', 'Записати думку'].join('\n'),
    ],
    [
      'formatted options',
      [question, first, '👍 — **Записати головну думку**'].join('\n'),
    ],
  ])('rejects %s before editorial review', async (_description, text) => {
    const { result, reviewerPrompts } = generate({ text });

    await expect(result).rejects.toMatchObject({
      response: {
        failures: [
          expect.objectContaining({ code: 'AI_POSTING_CAPTION_INVALID' }),
        ],
      },
    });
    expect(reviewerPrompts).toEqual([]);
  });

  it('keeps the invitation and rendered reaction options for a legacy vote', async () => {
    const text = `${question} Проголосуйте за свій варіант.`;
    const { result, writerPrompts, reviewerPrompts } = generate({
      name: 'Дві реакції',
      text,
      voteOptions: ['Вийти на коротку прогулянку', 'Записати головну думку'],
      review: (prompt) =>
        prompt.includes('unless the body asks the reader to vote'),
    });

    await expect(result).resolves.toMatchObject({
      generated: [
        {
          text: `👍 ${text}\n\n👍 — Вийти на коротку прогулянку\n❤️ — Записати головну думку\n\n${ending}`,
        },
      ],
      failures: [],
    });
    expect(writerPrompts[0]).toContain(
      'This rubric requires a request to vote',
    );
    expect(reviewerPrompts).toHaveLength(1);
  });

  it('keeps self-written vote options common when the question does not address the reader', async () => {
    const intro = 'Обидва способи добре працюють перед складною розмовою. Який варіант ближчий?';
    const { result } = generate({
      name: 'Швидкий вибір: дві реакції',
      text: `${intro}\n\n💬 — Вийти на коротку прогулянку\n\n⏱️ — Записати головну думку`,
    });

    await expect(result).resolves.toMatchObject({
      generated: [
        {
          text: expect.stringContaining(
            '\n❤️ — Вийти на коротку прогулянку\n👍 — Записати головну думку\n',
          ),
        },
      ],
      failures: [],
    });
  });
});
