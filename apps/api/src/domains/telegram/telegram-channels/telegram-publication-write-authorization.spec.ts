import { ForbiddenException } from '@nestjs/common';
import { TelegramPostBatchesController } from './telegram-post-batches.controller';
import {
  TelegramChannelPublicationScheduleController,
  TelegramPublicationSchedulesController,
} from './telegram-publication-schedules.controller';

const user = { sub: 'user-1' } as never;
const d = {} as never;
const any = () =>
  new Proxy({}, { get: () => jest.fn().mockResolvedValue({ ok: true }) });
const auth = (granted: string[]) => ({
  require: jest.fn(async (_u: string, key: string) => {
    if (!granted.includes(key)) throw new ForbiddenException(key);
  }),
});

describe('post batches write authorization', () => {
  const make = (granted: string[]) =>
    new TelegramPostBatchesController(
      any() as never,
      any() as never,
      any() as never,
      auth(granted) as never,
    );
  type C = TelegramPostBatchesController;
  const cases: Array<[string, (c: C) => Promise<unknown>]> = [
    ['posts.create', (c) => Promise.resolve(c.createDraft(user, d))],
    ['posts.create', (c) => Promise.resolve(c.importWorkflow(user, d))],
    ['posts.publish', (c) => Promise.resolve(c.createAndDispatch(user, d))],
    ['posts.create', (c) => Promise.resolve(c.addPost(user, 'b'))],
    ['posts.editAny', (c) => Promise.resolve(c.importPost(user, 'b', 'p', d))],
    ['posts.editAny', (c) => Promise.resolve(c.update(user, 'b', d))],
    ['posts.publish', (c) => Promise.resolve(c.dispatch(user, 'b', d))],
    ['posts.deleteAny', (c) => Promise.resolve(c.removeDraft(user, 'b'))],
  ];
  it('investor (view only) gets 403 on every write', async () => {
    for (const [, call] of cases)
      await expect(call(make(['posts.view']))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
  });
  it('each endpoint requires exactly its own key', async () => {
    const all = [...new Set(cases.map(([k]) => k))];
    for (const [key, call] of cases) {
      await expect(call(make([key]))).resolves.toBeDefined();
      await expect(
        call(make(all.filter((k) => k !== key))),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});

describe('publication schedules write authorization', () => {
  const calls: Array<(granted: string[]) => Promise<unknown>> = [
    (g) =>
      Promise.resolve(
        new TelegramPublicationSchedulesController(
          any() as never,
          auth(g) as never,
        ).create(user, d),
      ),
    (g) =>
      Promise.resolve(
        new TelegramPublicationSchedulesController(
          any() as never,
          auth(g) as never,
        ).update(user, 's', d),
      ),
    (g) =>
      Promise.resolve(
        new TelegramPublicationSchedulesController(
          any() as never,
          auth(g) as never,
        ).remove(user, 's'),
      ),
    (g) =>
      Promise.resolve(
        new TelegramChannelPublicationScheduleController(
          any() as never,
          auth(g) as never,
        ).put(user, 'c', d),
      ),
  ];
  it('requires channels.editAny; view-only gets 403', async () => {
    for (const call of calls) {
      await expect(call(['channels.view'])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(call(['channels.editAny'])).resolves.toBeDefined();
    }
  });
});
