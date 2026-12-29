import { TelegramManagedPostBulkService } from '../telegram-managed-post-bulk.service';
import { TelegramManagedPostIdentityService } from '../telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from '../telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from '../telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from '../telegram-managed-post-publisher.service';

export const at = (hour: number, minute = 0) =>
  new Date(Date.UTC(2100, 0, 1, hour, minute));

type PostWhere = {
  id?: { in?: string[]; notIn?: string[]; not?: string };
  scheduledAt?: { in: Date[] };
  OR?: { text?: unknown }[];
  text?: { contains?: string };
};

/** The real batch, publication and publisher over rows in memory. */
export function setupBatchSchedule(failSource = false, extra = 0) {
  const rows = [
    { id: 'target', title: 'Target', text: 'Ready', scheduledAt: at(10) },
    {
      id: 'source',
      title: 'Source',
      text: '[target](tg-post:target)',
      scheduledAt: at(11),
    },
    ...Array.from({ length: extra }, (_, i) => ({
      id: `other-${i}`,
      title: `Other ${i}`,
      text: 'Ready',
      scheduledAt: at(1, i),
    })),
  ].map((row) => ({
    ...row,
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    origin: 'SYSTEM',
    status: 'SCHEDULED',
    scheduleMode: 'LOCAL',
    botOnlySchedule: true,
    sourceId: 'bot',
    telegramRemoteStatus: 'NONE',
    telegramIdVerificationStatus: 'UNVERIFIED',
    scheduleTargetAt: null,
    scheduleIntentTimes: [],
    telegramScheduledMessageIds: [],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    imageUrls: [],
    mediaItems: [],
    buttonRows: [],
    updatedAt: new Date(),
    telegramChannel: { telegramChatId: '-100123' },
  }));
  const updates: string[] = [];
  const findMany = jest.fn(({ where }: { where: PostWhere }) => {
    if (where.id?.in)
      return Promise.resolve(
        rows
          .filter((row) => where.id.in.includes(row.id))
          .map((row) => ({ ...row })),
      );
    if (where.OR?.some((part: { text?: unknown }) => part.text))
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.status === 'SCHEDULED' && row.text.includes('tg-post:'),
          )
          .map((row) => ({ ...row })),
      );
    if (where.text?.contains)
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.status === 'SCHEDULED' &&
              row.id !== where.id?.not &&
              row.text.includes(where.text.contains),
          )
          .map((row) => ({ ...row })),
      );
    if (where.scheduledAt?.in)
      return Promise.resolve(
        rows
          .filter(
            (row) =>
              row.status === 'SCHEDULED' &&
              !where.id.notIn.includes(row.id) &&
              where.scheduledAt.in.some(
                (time: Date) => +time === +row.scheduledAt,
              ),
          )
          .map((row) => ({ ...row })),
      );
    return Promise.resolve([]);
  });
  const findFirst = jest.fn(({ where }: { where: { id: string } }) =>
    Promise.resolve({ ...rows.find((row) => row.id === where.id)! }),
  );
  const prisma = {
    telegramManagedPost: {
      findMany,
      findFirst,
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(rows.find((row) => row.id === where.id)),
      ),
      update: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          updates.push(where.id);
          const row = rows.find((item) => item.id === where.id)!;
          Object.assign(row, data);
          return Promise.resolve({ ...row });
        },
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: 'channel' }),
    },
    telegramManagedPostScheduleAdmission: {
      create: jest.fn(({ data }: { data: { postId: string } }) =>
        failSource && data.postId === 'source'
          ? Promise.reject(new Error('source refused'))
          : Promise.resolve({}),
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const presentation = new TelegramManagedPostPresentationService(
    new TelegramManagedPostIdentityService(prisma as never),
  );
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    {} as never,
    {} as never,
    {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceId: 'bot',
            sourceType: 'BOT',
            permissions: { canPostMessages: true, canDeleteMessages: true },
          },
        ]),
    } as never,
    {} as never,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource: () => Promise.resolve('test-token'),
    } as never,
    presentation,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const publication = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    publisher,
  );
  const service = new TelegramManagedPostBulkService(
    prisma as never,
    { info: jest.fn() } as never,
    { workspace: () => Promise.resolve('workspace') } as never,
    {} as never,
    { findOne: () => Promise.resolve({}) } as never,
    {} as never,
    publication,
  );
  const items = [
    { postId: 'target', scheduledAt: at(12).toISOString() },
    { postId: 'source', scheduledAt: at(13).toISOString() },
    ...Array.from({ length: extra }, (_, i) => ({
      postId: `other-${i}`,
      scheduledAt: at(15, i).toISOString(),
    })),
  ];
  return { rows, updates, findMany, service, items, prisma, publication };
}
