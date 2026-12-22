import { ForbiddenException } from '@nestjs/common';
import { TelegramAiPostingController } from './telegram-ai-posting.controller';
import { TelegramAiPostingPerformanceControlController } from './telegram-ai-posting-performance-control.controller';
import { TelegramAiPostingRhythmController } from './telegram-ai-posting-rhythm.controller';

const user = { sub: 'user-1' } as never;
const d = {} as never;
const res = {} as never;
const any = () =>
  new Proxy({}, { get: () => jest.fn().mockResolvedValue({ ok: true }) });
const auth = (granted: string[]) => ({
  require: jest.fn(async (_u: string, key: string) => {
    if (!granted.includes(key)) throw new ForbiddenException(key);
  }),
});
const generator = {
  generate: jest.fn(async (...args: unknown[]) => {
    const accepted = args[8];
    if (typeof accepted === 'function') accepted('run-1');
    return { ok: true };
  }),
};
const main = (g: string[]) =>
  new TelegramAiPostingController(
    any() as never,
    generator as never,
    any() as never,
    any() as never,
    any() as never,
    any() as never,
    any() as never,
    auth(g) as never,
    { start: jest.fn().mockResolvedValue({ runId: 'run-1' }) } as never,
  );

type Call = (g: string[]) => Promise<unknown>;
const cases: Array<[string, Call]> = [
  ['posts.editAny', async (g) => main(g).importSettings(user, 'c', d)],
  ['posts.editAny', async (g) => main(g).save(user, 'c', d)],
  ['posts.create', async (g) => main(g).generate(user, 'c', d)],
  ['posts.create', async (g) => main(g).generateStream(user, 'c', d, res)],
  ['posts.create', async (g) => main(g).generateInBackground(user, 'c', d)],
  ['posts.editAny', async (g) => main(g).clearTestRuns(user, 'c')],
  ['posts.editAny', async (g) => main(g).stopTestRun(user, 'c', 'r')],
  [
    'posts.create',
    async (g) => main(g).regenerateFailure(user, 'c', 'r', d, res),
  ],
  [
    'posts.editAny',
    async (g) => main(g).prepareBotImage(user, 'c', 'r', d as never),
  ],
  [
    'posts.editAny',
    async (g) => main(g).previewWatermark(user, 'c', 'r', d as never),
  ],
  ['posts.editAny', async (g) => main(g).review(user, 'c', 'r', d)],
  [
    'posts.editAny',
    async (g) =>
      new TelegramAiPostingRhythmController(
        any() as never,
        auth(g) as never,
      ).apply(user, 'c'),
  ],
  [
    'posts.editAny',
    async (g) =>
      new TelegramAiPostingPerformanceControlController(
        any() as never,
        auth(g) as never,
      ).classify(user, 'c', {
        telegramPostIds: [],
        classification: null,
      }),
  ],
];

describe('AI posting write authorization', () => {
  it('investor (view only) gets 403 on every write', async () => {
    for (const [, call] of cases)
      await expect(call(['posts.view'])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
  });

  it('each endpoint requires exactly its own key', async () => {
    const all = [...new Set(cases.map(([k]) => k))];
    for (const [key, call] of cases) {
      await expect(Promise.resolve(call([key]))).resolves.toBeDefined();
      await expect(call(all.filter((k) => k !== key))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });
});
