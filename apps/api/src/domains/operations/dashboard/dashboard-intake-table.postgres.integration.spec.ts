import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { readIntakeTable } from './dashboard-intake-table';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const start = new Date('2027-01-10T08:00:00.000Z');
const after = (hours: number) => new Date(+start + hours * 3_600_000);

integration('Admission table (PostgreSQL)', () => {
  let db: PrismaClient;
  const workspaceIds: string[] = [];

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires an explicitly configured localhost database');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterEach(() =>
    db.workspace.deleteMany({ where: { id: { in: workspaceIds.splice(0) } } }),
  );
  afterAll(() => db?.$disconnect());

  async function channel(title: string, workspaceId?: string) {
    if (!workspaceId) {
      const workspace = await db.workspace.create({
        data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
      });
      workspaceId = workspace.id;
      workspaceIds.push(workspaceId);
    }
    return db.telegramChannel.create({
      data: { workspaceId, title },
      select: { id: true, title: true, photoUrl: true, workspaceId: true },
    });
  }
  let event = 0n;
  const member = (
    { id, workspaceId }: { id: string; workspaceId: string },
    joined: number,
    left?: number,
    joinSource = 'request',
  ) =>
    db.telegramInviteLinkMember.create({
      data: {
        workspaceId,
        telegramChannelId: id,
        telegramUserId: randomUUID(),
        joinEventId: ++event,
        joinSource,
        joinedAt: after(joined),
        leftAt: left === undefined ? null : after(left),
      },
    });

  it('counts who joined, left and stayed in each window', async () => {
    const own = await channel('Synthetic A');
    const quiet = await channel('Synthetic B', own.workspaceId);
    const foreign = await channel('Synthetic foreign');
    await member(own, -5); // before the start of the test
    await member(own, 0, 10);
    await member(own, 1, 30);
    await member(own, 24); // the end of the window belongs to it
    await member(own, 40, 71);
    await member(own, 50, 100); // left after every window
    await member(own, 90);
    await member(own, 2, 3, 'public'); // not an admission
    await member(foreign, 1);

    const table = await readIntakeTable(
      db,
      own.workspaceId,
      [quiet, own],
      after(200),
      start,
    );
    expect(table.rows.map(({ title }) => title)).toEqual([
      'Synthetic A',
      'Synthetic B',
    ]);
    expect(table.rows[0]).toMatchObject({
      firstAt: start.toISOString(),
      windows: {
        24: { complete: true, joined: 3, left: 1, remaining: 2 },
        48: { complete: true, joined: 4, left: 2, remaining: 2 },
        72: { complete: true, joined: 5, left: 3, remaining: 2 },
      },
    });
    // No recorded admission is unknown, not zero.
    expect(table.rows[1]).toMatchObject({ firstAt: null, windows: null });
  });

  it('marks a running window and ignores what is still ahead', async () => {
    const own = await channel('Synthetic A');
    await member(own, 0, 29);
    await member(own, 26);
    const { rows } = await readIntakeTable(
      db,
      own.workspaceId,
      [own],
      after(28),
      start,
    );
    expect(rows[0].windows).toEqual({
      24: { complete: true, joined: 1, left: 0, remaining: 1 },
      48: { complete: false, joined: 2, left: 0, remaining: 2 },
      72: { complete: false, joined: 2, left: 0, remaining: 2 },
    });
  });

  it('leaves out links that need no approval and keeps unknown ones', async () => {
    const own = await channel('Synthetic A');
    for (const createsJoinRequest of [true, null, false]) {
      const link = await db.telegramInviteLink.create({
        data: {
          workspaceId: own.workspaceId,
          telegramChannelId: own.id,
          name: 'Synthetic link',
          url: `https://t.me/+${randomUUID()}`,
          createsJoinRequest,
        },
      });
      const { id } = await member(own, 1);
      await db.telegramInviteLinkMember.update({
        where: { id },
        data: { inviteLinkId: link.id },
      });
    }
    const { rows } = await readIntakeTable(
      db,
      own.workspaceId,
      [own],
      after(200),
      start,
    );
    expect(rows[0].windows?.['24'].joined).toBe(2);
  });
});
