import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Planner day after a manual move', () => {
  it('counts earlier publications and off-grid times but leaves advertising out', async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Local test database only');
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString }),
    });
    const workspace = await db.workspace.create({
      data: { name: 'Planner test', timezone: 'Europe/Kyiv' },
    });
    const workspaceId = workspace.id;
    const user = await db.user.create({
      data: {
        email: `planner-${workspaceId}@example.test`,
        name: 'QA',
        passwordHash: '-',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Calendar QA' },
      });
      const scope = { workspaceId, telegramChannelId: channel.id };
      const post = {
        ...scope,
        assignedMemberId: member.id,
        title: 'QA',
        text: 'QA',
      };
      const date = '2099-12-25';
      const at = (time: string) => new Date(`${date}T${time}:00+02:00`);
      await db.telegramPostPlannerSlot.createMany({
        data: ['09:10', '12:10', '17:10', '20:10'].map((time) => ({
          ...scope,
          time,
          timezone: 'Europe/Kyiv',
          weekday: new Date(date).getUTCDay(),
        })),
      });
      const group = await db.postGroup.create({
        data: {
          ...scope,
          title: 'Ads',
          createdByMemberId: member.id,
          isSystem: true,
        },
      });
      await db.telegramManagedPost.createMany({
        data: [
          { ...post, status: 'DRAFT' },
          { ...post, status: 'PUBLISHED', publishedAt: at('00:10') },
          {
            ...post,
            status: 'SCHEDULED',
            scheduledAt: at('12:00'),
            groupId: group.id,
          },
          { ...post, status: 'SCHEDULED', scheduledAt: at('20:10') },
        ],
      });
      const moved = await db.telegramManagedPost.create({
        data: { ...post, status: 'SCHEDULED', scheduledAt: at('13:10') },
      });
      await db.telegramManagedPostRevision.create({
        data: {
          ...post,
          telegramManagedPostId: moved.id,
          actorMemberId: member.id,
          status: 'SCHEDULED',
          scheduledAt: at('12:10'),
          reason: 'before_schedule',
        },
      });
      const service = new TelegramPostCalendarPlannerService(
        db as never,
        {
          resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
        } as never,
        {} as never,
        {} as never,
      );
      const preview = () =>
        service.preview(user.id, channel.id, { from: date, to: date });
      expect((await preview()).summary.availableSlots).toBe(1);
      await db.telegramManagedPost.create({
        data: { ...post, status: 'SCHEDULED', scheduledAt: at('09:10') },
      });
      expect((await preview()).summary.availableSlots).toBe(0);
      await db.telegramManagedPost.update({
        where: { id: moved.id },
        data: { scheduledAt: new Date('2100-01-05T11:10:00Z') },
      });
      const partial = await preview();
      expect(partial.assignments.map((item) => item.scheduledAt)).toEqual([
        at('17:10').toISOString(),
      ]);
    } finally {
      await db.telegramManagedPost.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  });
});
