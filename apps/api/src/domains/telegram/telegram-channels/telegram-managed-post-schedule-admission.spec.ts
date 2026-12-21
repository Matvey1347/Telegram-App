import { Prisma } from '@prisma/client';
import {
  admitManagedPostSchedule,
  managedPostScheduleAdmissionHttpError,
  persistLocalManagedPostSchedule,
} from './telegram-managed-post-schedule-admission';

const post = {
  id: 'post-1',
  workspaceId: 'ws',
  telegramChannelId: 'channel',
  updatedAt: new Date('2026-12-18T10:00:00Z'),
  status: 'DRAFT' as const,
  text: 'Same text',
  imageUrls: [],
  mediaItems: [],
  buttonRows: [],
};
const at = new Date('2026-12-18T20:00:00Z');

function tx(overrides: {
  create?: () => Promise<unknown>;
  current?: unknown;
  scheduled?: unknown[];
}) {
  return {
    telegramManagedPostScheduleAdmission: {
      create: overrides.create ?? (async () => ({})),
    },
    telegramManagedPost: {
      findUnique: async () => overrides.current ?? { id: post.id },
      findMany: async () => overrides.scheduled ?? [],
    },
  } as unknown as Prisma.TransactionClient;
}

async function refusal(client: Prisma.TransactionClient) {
  const error = await admitManagedPostSchedule(client, post, at).then(
    () => null,
    (caught: unknown) => caught,
  );
  return managedPostScheduleAdmissionHttpError(error)?.getResponse() as {
    code: string;
  };
}

describe('managed post schedule admission refusals', () => {
  it('names an identical post in the same channel and second as a duplicate, not a failed publish', async () => {
    const response = await refusal(
      tx({
        scheduled: [
          { text: 'Same text', imageUrls: [], mediaItems: [], buttonRows: [] },
        ],
      }),
    );
    expect(response.code).toBe('TELEGRAM_POST_SCHEDULE_DUPLICATE');
  });

  it('says a concurrent identical request is in progress', async () => {
    const response = await refusal(
      tx({
        create: async () => {
          throw new Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: 'x',
          });
        },
      }),
    );
    expect(response.code).toBe('TELEGRAM_POST_SCHEDULE_IN_PROGRESS');
  });

  it('says the post changed when it was edited during scheduling', async () => {
    const client = tx({});
    (
      client.telegramManagedPost as unknown as { findUnique: () => unknown }
    ).findUnique = async () => null;
    const response = await refusal(client);
    expect(response.code).toBe('TELEGRAM_POST_CHANGED_DURING_SCHEDULING');
  });

  it('refuses an edit after the editorial revision was checked, before occupying the slot', async () => {
    const insert = jest.fn();
    const prisma = { $transaction: jest.fn(async (run) => run(tx({ create: insert }))) };
    await expect(persistLocalManagedPostSchedule(
      prisma as never,
      { ...post, scheduleMode: null, botOnlySchedule: false, updatedAt: new Date(+post.updatedAt + 1) },
      at,
      { sourceId: 'bot', sourceType: 'BOT' },
      { publicationSlotId: 'slot', expectedUpdatedAt: post.updatedAt },
    )).rejects.toHaveProperty('response.code', 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING');
    expect(insert).not.toHaveBeenCalled();
  });

  it('admits a different post in the same second', async () => {
    await expect(
      admitManagedPostSchedule(
        tx({
          scheduled: [
            { text: 'Other', imageUrls: [], mediaItems: [], buttonRows: [] },
          ],
        }),
        post,
        at,
      ),
    ).resolves.toBeUndefined();
  });
});
