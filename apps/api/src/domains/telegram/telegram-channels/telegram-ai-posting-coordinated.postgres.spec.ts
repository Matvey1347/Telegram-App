import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { TelegramBotApiError } from '../../../telegram/shared/bot/telegram-bot-api.types';
import { dispatchDueAutopilotNotifications } from '../../operations/notifications/ai-posting-autopilot-delivery';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { PublicationSlotOccupiedError } from './telegram-managed-post-publication-slot';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { TelegramAiPostingCoordinatedService } from './telegram-ai-posting-coordinated.service';

const databaseUrl = process.env.AI_POSTING_TEST_DATABASE_URL ?? '';
type Race =
  | 'slot taken'
  | 'edited draft'
  | 'pool exhausted'
  | 'uncertain admission'
  | 'native pool uncertainty'
  | 'interrupted uncertainty';
const poolTimeout = new Prisma.PrismaClientKnownRequestError(
  'Fixture pool timeout',
  {
    code: 'P2024',
    clientVersion: Prisma.prismaVersion.client,
  },
);
const uncertain = new Error('Fixture connection lost after admission');
const schedulingRaces: Record<Race, Error> = {
  'slot taken': new PublicationSlotOccupiedError('Fixture slot taken'),
  'edited draft': telegramPostsBadRequest(
    'TELEGRAM_POST_CHANGED_DURING_SCHEDULING',
    'Fixture draft edit',
  ),
  'pool exhausted': poolTimeout,
  'uncertain admission': uncertain,
  'native pool uncertainty': poolTimeout,
  'interrupted uncertainty': uncertain,
};

const local =
  /^postgres(?:ql)?:\/\/[^/]*@127\.0\.0\.1:\d+\/codex_ai_posting_test$/.test(
    databaseUrl,
  );

(local ? describe : describe.skip)('coordinated Autopilot persistence', () => {
  it.each([
    'replay',
    'rate limit',
    'ambiguous send',
    'channel retries',
    ...Object.keys(schedulingRaces),
  ])(
    'reports a five-channel batch durably (%s)',
    async (scenario) => {
      const db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: databaseUrl }),
      });
      const workspace = await db.workspace.create({
        data: { name: 'Coordinated autopilot fixture' },
      });
      const user = await db.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          passwordHash: 'fixture',
          name: 'Fixture Owner',
        },
      });
      try {
        await db.workspaceMember.create({
          data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
        });
        const channels = await Promise.all(
          [
            'Daily',
            'Favorites',
            'Women',
            'Technique',
            'Business',
            'Excluded',
          ].map((title) =>
            db.telegramChannel.create({
              data: { workspaceId: workspace.id, title },
            }),
          ),
        );
        await db.telegramAiPostingSettings.createMany({
          data: channels.map((channel) => ({
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            autopilotEnabled: true,
            mode: 'AUTOPILOT',
            configuration: {
              autopilotScheduleViaBot: scenario !== 'native pool uncertainty',
            },
            autopilotNextRunAt: new Date(1),
            autopilotLastSummary: { batchRequest: { count: 10 } },
          })),
        });
        const day = (offset: number) =>
          new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
        const deployment = {
          coordinatedAutopilot: JSON.stringify({
            workspaceId: workspace.id,
            channelIds: channels.slice(0, 5).map(({ id }) => id),
            firstRunOn: day(-1),
            firstThrough: day(20),
          }),
        };
        const blocked = channels
          .slice(0, 5)
          .map(({ id }) => id)
          .sort()[0];
        const race = schedulingRaces[scenario as Race];
        const times = [1, 2].map((days) =>
          new Date(Date.now() + days * 86_400_000).toISOString(),
        );
        const occupied = new Map<string, string>();
        const calendar = jest.fn(() =>
          Promise.resolve({
            [blocked]: times.map((scheduledAt, index) => ({
              slotId: String(index),
              kind: 'CONTENT',
              scheduledAt,
              timezone: 'Europe/Kyiv',
              postId: occupied.get(scheduledAt) ?? null,
              state: occupied.has(scheduledAt) ? 'OCCUPIED' : 'AVAILABLE',
            })),
          }),
        );
        const scheduleManagedPost = jest.fn(
          (
            _userId: string,
            _channelId: string,
            id: string,
            dto: { scheduledAt: string },
          ) => {
            if (race && scheduleManagedPost.mock.calls.length === 1) {
              if (scenario === 'slot taken')
                occupied.set(dto.scheduledAt, 'competing-post');
              return Promise.reject(race);
            }
            occupied.set(dto.scheduledAt, id);
            return Promise.resolve({ scheduleMode: 'LOCAL' });
          },
        );
        const count = jest.fn(() => Promise.resolve(6));
        if (scenario === 'interrupted uncertainty')
          count.mockResolvedValueOnce(6).mockRejectedValueOnce(poolTimeout);
        const generate = jest.fn();
        const channel = new TelegramAiPostingAutopilotChannelService(
          {
            telegramAiPostingSettings: db.telegramAiPostingSettings,
            telegramAiPostingAutopilotRun: db.telegramAiPostingAutopilotRun,
            telegramAiPostingAutopilotStage: db.telegramAiPostingAutopilotStage,
            workspaceMember: db.workspaceMember,
            telegramChannel: db.telegramChannel,
            telegramChannelPublicationScheduleAssignment: {
              findFirst: () =>
                Promise.resolve({
                  selectionMode: 'FULL',
                  selectedSlots: [],
                  schedule: { slots: [{ id: '0', time: '09:00' }] },
                }),
            },
            telegramManagedPost: {
              count,
              findMany: ({
                where,
                take,
              }: {
                where: { id: { notIn: string[] } };
                take: number;
              }) =>
                Promise.resolve(
                  ['draft-a', 'draft-b', 'draft-c']
                    .filter(
                      (id) =>
                        !where.id.notIn.includes(id) &&
                        ![...occupied.values()].includes(id),
                    )
                    .slice(0, take)
                    .map((id) => ({ id })),
                ),
            },
            $queryRaw: () => Promise.resolve([]),
          } as never,
          { generate } as never,
          {} as never,
          { occurrencesByChannels: calendar } as never,
          { scheduleManagedPost } as never,
          { require: jest.fn() } as never,
        );
        const run = jest.fn(
          (
            _workspaceId: string,
            channelId: string,
            runId: string,
            owner: string,
            window: { start: Date; end: Date },
          ) => {
            if (race && channelId === blocked)
              return channel.run(workspace.id, channelId, runId, owner, window);
            if (scenario === 'channel retries' && channelId === blocked)
              throw Object.assign(new Error('Fixture database timeout'), {
                code: 'P2024',
              });
            return {
              status: 'COMPLETED',
              generated: 0,
              scheduled: 1,
              readyDrafts: 0,
              scheduleMode: 'LOCAL',
              coverageDays: 20,
              coveredThrough: day(20),
              openSlots: 1,
              errors: [],
            };
          },
        );
        const modules = {
          registerRequestByContextId: jest.fn(),
          resolve: jest.fn(() => Promise.resolve({ run })),
        };
        const worker = () =>
          new TelegramAiPostingCoordinatedService(
            db as never,
            modules as never,
            new TelegramAiPostingAutopilotNotificationService(
              db as never,
              modules as never,
            ),
            deployment as never,
          );
        for (let i = 0; i < 5; i++) await worker().processDue();

        expect(run).toHaveBeenCalledTimes(5);
        expect(worker().scope).toBeUndefined();
        if (race) {
          const where = {
            workspaceId: workspace.id,
            telegramChannelId: blocked,
          };
          if (
            scenario === 'uncertain admission' ||
            scenario === 'native pool uncertainty'
          ) {
            expect(
              await db.telegramAiPostingAutopilotRun.findFirstOrThrow({
                where,
              }),
            ).toMatchObject({ status: 'PARTIAL', attempts: 1 });
            expect(scheduleManagedPost).toHaveBeenCalledTimes(1);
            expect(calendar).toHaveBeenCalledTimes(1);
          } else {
            expect(
              await db.telegramAiPostingAutopilotRun.findFirstOrThrow({
                where,
              }),
            ).toMatchObject({
              status: 'RETRY',
              attempts: 1,
              completedAt: null,
            });
            await db.telegramAiPostingAutopilotRun.updateMany({
              where,
              data: { startedAt: new Date(Date.now() - 6 * 60_000) },
            });
            await worker().processDue();
            expect(calendar).toHaveBeenCalledTimes(2);
            expect(
              scheduleManagedPost.mock.calls
                .slice(1)
                .map(([, , , dto]) => dto.scheduledAt),
            ).toEqual(
              scenario === 'slot taken' ||
                scenario === 'interrupted uncertainty'
                ? times.slice(1)
                : times,
            );
            expect(
              await db.telegramAiPostingAutopilotRun.findFirstOrThrow({
                where,
              }),
            ).toMatchObject({
              attempts: 2,
              summary: {
                openSlots: scenario === 'interrupted uncertainty' ? 1 : 0,
              },
            });
            if (scenario === 'interrupted uncertainty')
              expect(
                scheduleManagedPost.mock.calls.map(([, , postId]) => postId),
              ).toEqual(['draft-a', 'draft-b']);
          }
          expect(generate).not.toHaveBeenCalled();
        }
        expect(
          await db.telegramAiPostingSettings.count({
            where: {
              workspaceId: workspace.id,
              autopilotNextRunAt: new Date(1),
              autopilotLastSummary: { equals: { batchRequest: { count: 10 } } },
            },
          }),
        ).toBe(channels.length);
        if (scenario === 'channel retries') {
          expect(
            run.mock.calls.slice(1).map(([, channelId]) => channelId),
          ).not.toContain(blocked);
          for (let i = 0; i < 2; i++) {
            await expect(worker().processDue()).resolves.toBeNull();
            await db.telegramAiPostingAutopilotRun.updateMany({
              where: { workspaceId: workspace.id, telegramChannelId: blocked },
              data: { startedAt: new Date(Date.now() - 6 * 60_000) },
            });
            await worker().processDue();
          }
          expect(
            run.mock.calls.filter(([, channelId]) => channelId === blocked),
          ).toHaveLength(3);
        }
        await Promise.all([worker().processDue(), worker().processDue()]);
        expect(run).not.toHaveBeenCalledWith(
          workspace.id,
          channels[5].id,
          expect.anything(),
          expect.anything(),
          expect.anything(),
        );
        expect(await worker().processDue()).toBeNull();

        const [delivery] =
          await db.telegramAiPostingNotificationDelivery.findMany({
            where: { workspaceId: workspace.id },
          });
        expect(delivery).toMatchObject({
          transport: 'TELEGRAM_GROUP',
          status: 'PENDING',
        });
        expect(delivery.telegramMessage).toContain('Автопилот · 5');
        expect(delivery.telegramMessage).toContain('вільні слоти · 1');
        expect(delivery.telegramMessage).toContain('$0.00');
        const send = jest.fn(() => Promise.resolve());
        if (scenario === 'rate limit') {
          send.mockRejectedValue(
            new TelegramBotApiError('rate limited', 'TRANSIENT', {
              explicitRejected: true,
              errorCode: 429,
              retryAfterSeconds: 30,
            }),
          );
        } else if (scenario === 'ambiguous send') {
          send.mockRejectedValue(
            new TelegramBotApiError('connection lost', 'TRANSIENT'),
          );
        }
        const dispatch = (persistence: unknown = db) =>
          dispatchDueAutopilotNotifications(
            persistence as never,
            1,
            {
              runId: delivery.runId,
              eventKey: delivery.eventKey,
              transport: delivery.transport,
            },
            send,
            jest.fn(),
            jest.fn(),
          );
        await Promise.all([dispatch(), dispatch()]);
        await dispatch();
        expect(send).toHaveBeenCalledTimes(1);
        const readDelivery = () =>
          db.telegramAiPostingNotificationDelivery.findUniqueOrThrow({
            where: { id: delivery.id },
          });
        if (scenario === 'rate limit') {
          await dispatch({
            telegramAiPostingNotificationDelivery: {
              findMany: () => Promise.resolve([delivery]),
              updateMany: (
                args: Parameters<
                  typeof db.telegramAiPostingNotificationDelivery.updateMany
                >[0],
              ) => db.telegramAiPostingNotificationDelivery.updateMany(args),
            },
          });
          expect(send).toHaveBeenCalledTimes(1);
          for (let i = 0; i < 2; i++) {
            expect((await readDelivery()).nextAttemptAt).toBeInstanceOf(Date);
            await db.telegramAiPostingNotificationDelivery.update({
              where: { id: delivery.id },
              data: { nextAttemptAt: new Date(0) },
            });
            await dispatch();
          }
          expect(send).toHaveBeenCalledTimes(3);
          expect((await readDelivery()).nextAttemptAt).toBeNull();
        }
        if (scenario === 'ambiguous send')
          expect(await readDelivery()).toMatchObject({
            status: 'FAILED',
            attempts: 1,
            nextAttemptAt: null,
          });
        expect(
          await db.telegramAiPostingNotificationDelivery.count({
            where: { workspaceId: workspace.id },
          }),
        ).toBe(1);
      } finally {
        await db.telegramAiPostingAutopilotRun.deleteMany({
          where: { workspaceId: workspace.id },
        });
        await db.workspace.delete({ where: { id: workspace.id } });
        await db.user.delete({ where: { id: user.id } });
        await db.$disconnect();
      }
    },
    30_000,
  );
});
