import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { loadCampaignUnsubscribes } from './ad-campaign-unsubscribes';

const connectionString = process.env.INVITE_LINKS_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

type Point = [joined: number | null, pending: number | null];

integration('campaign unsubscribes in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let channelId: string;
  let sequence = 0;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('Local invite links database only');
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  beforeEach(async () => {
    workspaceId = (await db.workspace.create({ data: { name: 'Unsubscribes QA', primaryCurrency: 'UAH', secondaryCurrency: 'UAH' } })).id;
    channelId = (await db.telegramChannel.create({ data: { workspaceId, title: 'Fixture' } })).id;
  });
  afterEach(async () => db.workspace.delete({ where: { id: workspaceId } }));
  afterAll(async () => db?.$disconnect());

  const campaign = () => db.adCampaign.create({
    data: {
      workspaceId, telegramChannelId: channelId, title: 'C', status: 'active',
      price: 1, currency: 'UAH', priceInPrimaryCurrency: 1, exchangeRateToPrimary: 1,
    },
  });
  /** `history` is what each sync stored, the last argument is the link now. */
  async function link(adCampaignId: string, history: Point[], now: [number, number], joinedObserved = true, startHour = 0) {
    const { id } = await db.telegramInviteLink.create({
      data: {
        workspaceId, telegramChannelId: channelId, adCampaignId, name: 'L', url: `https://t.me/+${adCampaignId}${sequence++}`,
        joinedCount: now[0], requestedCount: now[1], joinedObserved, requestedObserved: true,
      },
    });
    await db.telegramInviteLinkSnapshot.createMany({
      data: history.map(([joinedCount, requestedCount], index) => ({
        workspaceId, telegramChannelId: channelId, inviteLinkId: id, adCampaignId, joinedCount, requestedCount,
        syncedAt: new Date(Date.UTC(2026, 11, 14, startHour + index)),
      })),
    });
    return id;
  }
  async function shown(id: string) {
    const result = await loadCampaignUnsubscribes(db as never, workspaceId, [{ id, inviteLinks: [{}] }]);
    return result.get(id) ?? null;
  }

  it('counts those who left among accepted requests, not among pending ones', async () => {
    const { id } = await campaign();
    // 1078 requests, 99 accepted, 86 stayed: Telegram's own log says 13 of 99 left.
    await link(id, [[0, 1076], [0, 1078], [93, 979]], [86, 979]);
    expect(await shown(id)).toEqual({ subscribed: 99, left: 13, percent: 13.1 });
  });

  it('adds up links that were synced at different moments', async () => {
    const { id } = await campaign();
    await link(id, [[100, 0], [60, 0]], [50, 0]);
    await link(id, [[80, 0], [70, 0]], [50, 0], true, 10);
    expect(await shown(id)).toEqual({ subscribed: 180, left: 80, percent: 44.4 });
  });

  it('counts people who joined after others had left', async () => {
    const { id } = await campaign();
    await link(id, [[10, 0], [6, 0], [9, null]], [8, 0]);
    expect(await shown(id)).toEqual({ subscribed: 13, left: 5, percent: 38.5 });
  });

  it('does not take withdrawn requests for unsubscribes', async () => {
    const { id } = await campaign();
    await link(id, [[0, 1689], [0, 1683], [4, 1679]], [4, 1670]);
    expect(await shown(id)).toEqual({ subscribed: 4, left: 0, percent: 0 });
  });

  it('has no share while nobody subscribed or Telegram has not reported the link', async () => {
    const waiting = await campaign();
    await link(waiting.id, [[0, 50]], [0, 45]);
    const unread = await campaign();
    await link(unread.id, [], [0, 0], false);
    expect(await shown(waiting.id)).toBeNull();
    expect(await shown(unread.id)).toBeNull();
  });

  it('ignores what the link brought to another campaign', async () => {
    const earlier = await campaign();
    const { id } = await campaign();
    const linkId = await link(id, [[40, 0]], [30, 0]);
    await db.telegramInviteLinkSnapshot.create({
      data: {
        workspaceId, telegramChannelId: channelId, inviteLinkId: linkId, adCampaignId: earlier.id,
        joinedCount: 500, requestedCount: 0, syncedAt: new Date(Date.UTC(2026, 10, 1)),
      },
    });
    expect(await shown(id)).toEqual({ subscribed: 40, left: 10, percent: 25 });
  });
});
