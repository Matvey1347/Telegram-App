import { TelegramInviteMembershipService } from './telegram-invite-membership.service';
import type { InviteMembershipEvent } from '@api/telegram/shared/invites/telegram-invite-membership-events';

type Row = {
  id: string;
  workspaceId: string;
  telegramChannelId: string;
  inviteLinkId: string | null;
  telegramUserId: string;
  joinEventId: bigint;
  joinedAt: Date;
  leftEventId: bigint | null;
  leftAt: Date | null;
};

/** In-memory stand-in for the tables the ledger touches. */
function fakePrisma() {
  const rows: Row[] = [];
  const links = [
    { id: 'link-a', url: 'https://t.me/+AAA' },
    { id: 'link-b', url: 'https://t.me/+BBB' },
    { id: 'link-legacy', url: 'https://t.me/joinchat/LEGACY' },
  ];
  const calls = { queries: 0 };
  const prisma = {
    telegramInviteLink: {
      findMany: async ({ where }: any) => {
        calls.queries += 1;
        return links.filter((link) => where.OR.some(({ url }: any) => url.in?.includes(link.url) || (url.startsWith !== undefined && link.url.startsWith(url.startsWith))));
      },
    },
    telegramInviteLinkMember: {
      findMany: async ({ where }: any) => {
        calls.queries += 1;
        return rows
          .filter(
            (row) =>
              (!where.workspaceId || where.workspaceId === row.workspaceId) &&
              (!where.joinEventId || where.joinEventId.in.includes(row.joinEventId)) &&
              (!where.telegramUserId || where.telegramUserId.in.includes(row.telegramUserId)) &&
              (where.leftAt !== null || row.leftAt === null),
          )
          .sort((a, b) => Number(a.joinEventId - b.joinEventId));
      },
      createMany: async ({ data, skipDuplicates }: any) => {
        calls.queries += 1;
        let count = 0;
        for (const item of data) {
          if (skipDuplicates && rows.some((r) => r.joinEventId === item.joinEventId)) continue;
          rows.push({ id: `m${rows.length}`, leftEventId: null, leftAt: null, ...item });
          count += 1;
        }
        return { count };
      },
      groupBy: async () =>
        Object.values(
          rows.reduce<Record<string, any>>((acc, row) => {
            const key = `${row.inviteLinkId}|${row.leftAt?.getTime() ?? ''}`;
            acc[key] ??= { inviteLinkId: row.inviteLinkId, leftAt: row.leftAt, _count: { _all: 0 } };
            acc[key]._count._all += 1;
            return acc;
          }, {}),
        ),
    },
    $executeRaw: async (_sql: TemplateStringsArray, ids: string[], eventIds: bigint[] | string[], ats: Date[] | string, workspaceId: string) => {
      calls.queries += 1;
      if (typeof ats === 'string') {
        ids.forEach((id, i) => {
          const row = rows.find((r) => r.id === id && r.workspaceId === ats && r.inviteLinkId === null);
          if (row) row.inviteLinkId = eventIds[i] as string;
        });
        return;
      }
      ids.forEach((id, i) => {
        const row = rows.find((r) => r.id === id && r.workspaceId === workspaceId && !r.leftAt);
        if (row) Object.assign(row, { leftEventId: eventIds[i], leftAt: ats[i] });
      });
    },
  };
  return { prisma, rows, calls, links };
}

const T = new Date('2026-12-15T10:00:00Z'); // every event shares one second
const join = (eventId: number, userId: string, link: string): InviteMembershipEvent =>
  ({ kind: 'join', eventId: String(eventId), userId, at: T, link, source: 'link' });
const leave = (eventId: number, userId: string): InviteMembershipEvent =>
  ({ kind: 'leave', eventId: String(eventId), userId, at: T });

describe('TelegramInviteMembershipService', () => {
  it('counts a join and a later leave on the same link', async () => {
    const { prisma } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+AAA'), join(2, '11', 'https://t.me/+AAA'), leave(3, '10')]);
    const stats = await service.statsForLinks('ws', ['link-a', 'link-b']);
    expect(stats.get('link-a')).toEqual({ joined: 2, left: 1, unsubscribePercent: 50 });
    expect(stats.get('link-b')).toEqual({ joined: 0, left: 0, unsubscribePercent: null });
  });

  it('keeps leave and rejoin through another link apart within one second', async () => {
    const { prisma } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [
      join(1, '10', 'https://t.me/+AAA'),
      leave(2, '10'),
      join(3, '10', 'https://t.me/+BBB'),
    ]);
    const stats = await service.statsForLinks('ws', ['link-a', 'link-b']);
    expect(stats.get('link-a')).toMatchObject({ joined: 1, left: 1 });
    expect(stats.get('link-b')).toMatchObject({ joined: 1, left: 0 });
  });

  it('keeps two joins of the same user on the same link, and closes only the one open at the leave', async () => {
    const { prisma } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [
      join(1, '10', 'https://t.me/+AAA'),
      leave(2, '10'),
      join(3, '10', 'https://t.me/+AAA'),
    ]);
    expect((await service.statsForLinks('ws', ['link-a'])).get('link-a')).toMatchObject({ joined: 2, left: 1 });
  });

  it('closes a stored membership from a later batch and ignores a replay of both batches', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    const first = [join(1, '10', 'https://t.me/+AAA')];
    const second = [leave(2, '10'), join(3, '10', 'https://t.me/+BBB')];
    await service.record('ws', 'ch', first);
    await service.record('ws', 'ch', second);
    await service.record('ws', 'ch', first);
    await service.record('ws', 'ch', second);
    expect(rows.map((r) => [r.inviteLinkId, r.leftAt !== null])).toEqual([
      ['link-a', true],
      ['link-b', false],
    ]);
  });

  it('matches a legacy joinchat catalog URL to the admin-log link', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+LEGACY')]);
    expect(rows).toHaveLength(1);
    expect(rows[0].inviteLinkId).toBe('link-legacy');
  });

  it('keeps an unknown-link join without attributing it and records a later leave', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    const counts = await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+UNKNOWN'), leave(2, '10')]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ inviteLinkId: null, telegramUserId: '10', leftEventId: 2n });
    expect(counts).toMatchObject({ unknown: 1, saved: 1 });
  });

  it('attributes a shortened link only when its prefix uniquely identifies a catalog link', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+AA…'), join(2, '11', 'https://t.me/+…')]);
    expect(rows.map((row) => row.inviteLinkId)).toEqual(['link-a', null]);
  });

  it('does not attribute a shortened link with no hash even with a single catalog link', async () => {
    const { prisma, rows, links } = fakePrisma();
    links.splice(1);
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+…')]);
    expect(rows[0].inviteLinkId).toBeNull();
  });

  it('does not attribute a shared nonempty prefix', async () => {
    const { prisma, rows, links } = fakePrisma();
    links.push({ id: 'link-a2', url: 'https://t.me/+AAB' });
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+AA…')]);
    expect(rows[0].inviteLinkId).toBeNull();
  });

  it('matches three-dot and legacy-format shortened links', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [
      join(1, '10', 'https://t.me/+AA...'),
      join(2, '11', 'https://t.me/joinchat/LEG…'),
    ]);
    expect(rows.map((row) => row.inviteLinkId)).toEqual(['link-a', 'link-legacy']);
  });

  it('replays an unattributed join and leave without duplicates', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    const events = [join(1, '10', 'https://t.me/+UNKNOWN'), leave(2, '10')];
    await service.record('ws', 'ch', events);
    const replay = await service.record('ws', 'ch', events);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ inviteLinkId: null, leftEventId: 2n });
    expect(replay.saved).toBe(0);
  });

  it('does not close an older open membership when a later leave is replayed', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    const events = [join(10, '10', 'https://t.me/+AAA'), join(50, '10', 'https://t.me/+BBB'), leave(60, '10')];
    await service.record('ws', 'ch', events);
    await service.record('ws', 'ch', events);
    expect(rows.map((row) => row.leftEventId)).toEqual([null, 60n]);
  });

  it('attributes a replay only after the full link becomes known', async () => {
    const { prisma, rows, links } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    const events = [join(1, '10', 'https://t.me/+LATER')];
    await service.record('ws', 'ch', events);
    links.push({ id: 'later', url: 'https://t.me/+LATER' });
    await service.record('ws', 'ch', events);
    expect(rows).toHaveLength(1);
    expect(rows[0].inviteLinkId).toBe('later');
  });

  it('stores the source of each admission independently of link attribution', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [
      { kind: 'join', eventId: '1', userId: '1', at: T, link: null, source: 'request' },
      { kind: 'join', eventId: '2', userId: '2', at: T, link: null, source: 'link' },
      { kind: 'join', eventId: '3', userId: '3', at: T, link: null, source: 'public' },
    ]);
    expect(rows.map((row) => (row as Row & { joinSource: string }).joinSource)).toEqual(['request', 'link', 'public']);
  });

  it('does not touch memberships of another workspace', async () => {
    const { prisma, rows } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', [join(1, '10', 'https://t.me/+AAA')]);
    rows[0].workspaceId = 'other';
    await service.record('ws', 'ch', [leave(2, '10')]);
    expect(rows[0].leftAt).toBeNull();
  });

  it('uses a bounded number of queries however many leaves a batch has', async () => {
    const { prisma, calls } = fakePrisma();
    const service = new TelegramInviteMembershipService(prisma as never);
    await service.record('ws', 'ch', Array.from({ length: 20 }, (_, i) => join(i + 1, String(i), 'https://t.me/+AAA')));
    calls.queries = 0;
    await service.record('ws', 'ch', Array.from({ length: 20 }, (_, i) => leave(100 + i, String(i))));
    expect(calls.queries).toBeLessThanOrEqual(2);
    // Mixed batch (joins and leaves, stored and new): the worst case is five queries.
    calls.queries = 0;
    await service.record('ws', 'ch', [
      ...Array.from({ length: 10 }, (_, i) => join(200 + i, String(i), 'https://t.me/+BBB')),
      ...Array.from({ length: 10 }, (_, i) => leave(300 + i, String(i))),
    ]);
    expect(calls.queries).toBeLessThanOrEqual(5);
  });
});
