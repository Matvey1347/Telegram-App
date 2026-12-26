import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { readIntakeTest } from './dashboard-intake-test';

const url = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = url ? describe : describe.skip;

integration('intake with an unattributed admission in PostgreSQL', () => {
  it('counts the admission and its departure', async () => {
    const target = new URL(url!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error(
        'Requires an explicitly configured localhost test database',
      );
    }
    const db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: 'R10122 test fixture' },
    });
    try {
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Прийом дня' },
      });
      await db.telegramInviteLinkMember.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          inviteLinkId: null,
          telegramUserId: '10122',
          joinEventId: 10122n,
          joinedAt: new Date('2026-12-26T01:00:00Z'),
          leftAt: new Date('2026-12-26T02:00:00Z'),
        },
      });
      const result = await readIntakeTest(
        db as never,
        workspace.id,
        [{ id: channel.id, title: channel.title }],
        [['Прийом дня']],
        new Date('2026-12-28T00:00:00Z'),
        new Date('2026-12-26T00:00:00Z'),
      );
      expect(result.channels[0].admitted).toBe(1);
      expect(result.channels[0].day1).toMatchObject({
        accepted: 1,
        left: 1,
        remaining: 0,
      });
    } finally {
      await db.telegramInviteLinkMember.deleteMany({
        where: { workspaceId: workspace.id },
      });
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.$disconnect();
    }
  });
});
