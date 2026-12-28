import { readTelegramInviteState } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { TelegramEndingLinkCheckService } from './telegram-ending-link-check.service';

jest.mock('@api/telegram/shared/invites/telegram-invite-page.service', () => ({
  readTelegramInviteState: jest.fn(),
}));
const read = jest.mocked(readTelegramInviteState);
const NOW = new Date('2026-12-28T00:00:00Z');

const channel = (id: string, hash: string, ending?: string) => ({
  id,
  title: `Channel ${id}`,
  username: null,
  description: null,
  inviteLink: null,
  defaultInviteLink: { url: `https://t.me/+${hash}`, isRevoked: false },
  publicInviteLink: null,
  presentationIcon: null,
  aiPostingSettings: { configuration: ending ? { ending } : {} },
});

function setup(
  channels: unknown[],
  posts: Array<{ telegramChannelId: string; text: string | null }> = [],
) {
  const insertMany = jest.fn((_: unknown, rows: unknown[]) =>
    Promise.resolve(rows.map((_row, index) => ({ id: `n-${index}` }))),
  );
  const publish = jest.fn().mockResolvedValue(undefined);
  const findPosts = jest.fn().mockResolvedValue(posts);
  const findMembers = jest
    .fn()
    .mockResolvedValue([{ id: 'm' }, { id: 'no-rights' }]);
  const service = new TelegramEndingLinkCheckService(
    {
      telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
      telegramManagedPost: { findMany: findPosts },
      workspaceMember: { findMany: findMembers },
    } as never,
    { insertMany } as never,
    { publish } as never,
    {
      canReceive: () => true,
      has: ({ id }: { id: string }) => id === 'm',
    } as never,
  );
  const warnings = () =>
    insertMany.mock.calls.flatMap(
      ([, rows]) => rows as Array<Record<string, any>>,
    );
  return { service, warnings, publish, findPosts, findMembers };
}

describe('links in channel endings (R240)', () => {
  beforeEach(() => read.mockReset());

  it('warns about a dead link and counts the coming posts that carry it', async () => {
    read.mockImplementation((hash) =>
      Promise.resolve(hash === 'DeadHash01' ? 'DEAD' : 'ALIVE'),
    );
    const { service, warnings, publish, findPosts } = setup(
      [channel('a', 'DeadHash01'), channel('b', 'AliveHash1')],
      [
        { telegramChannelId: 'a', text: 'One\n\nhttps://t.me/+DeadHash01' },
        {
          telegramChannelId: 'a',
          text: 'Two\n\n[A](https://t.me/+DeadHash01)',
        },
        { telegramChannelId: 'b', text: 'Three' },
      ],
    );
    await expect(service.checkWorkspace('w', NOW)).resolves.toEqual({
      checked: 2,
      dead: 1,
    });
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toMatchObject({
      recipientMemberId: 'm',
      metadata: { telegramChannelId: 'a', posts: 2 },
      targetUrl: '/telegram-posts/a/calendar',
    });
    expect(warnings()[0].title).toContain('Channel a');
    expect(publish).toHaveBeenCalledWith(['n-0']);
    expect(findPosts.mock.calls[0][0].where).toMatchObject({
      workspaceId: 'w',
      status: 'SCHEDULED',
      adSalePlacements: { none: {} },
      mutualPromotionDelivery: { is: null },
      botAdLink: { is: null },
    });
  });

  it('finds a dead link that only scheduled posts still carry', async () => {
    read.mockImplementation((hash) =>
      Promise.resolve(hash === 'OldHash001' ? 'DEAD' : 'ALIVE'),
    );
    const { service, warnings } = setup(
      [channel('a', 'NewHash001')],
      [{ telegramChannelId: 'a', text: 'Text\n\nhttps://t.me/+OldHash001' }],
    );
    await service.checkWorkspace('w', NOW);
    expect(warnings().map((row) => row.metadata.posts)).toEqual([1]);
  });

  it('reads the configured ending rather than the default link', async () => {
    read.mockResolvedValue('ALIVE');
    const { service } = setup([
      channel('a', 'Default001', '[A](https://t.me/+Configured1)'),
    ]);
    await service.checkWorkspace('w', NOW);
    expect(read.mock.calls).toEqual([['Configured1']]);
  });

  it('stays silent when Telegram gives no clear or no repeated answer', async () => {
    const answers = { FirstHash1: ['UNKNOWN'], SecondHash: ['DEAD', 'ALIVE'] };
    read.mockImplementation((hash) =>
      Promise.resolve(answers[hash as keyof typeof answers].shift() as never),
    );
    const { service, warnings } = setup([
      channel('a', 'FirstHash1'),
      channel('b', 'SecondHash'),
    ]);
    await expect(service.checkWorkspace('w', NOW)).resolves.toEqual({
      checked: 2,
      dead: 0,
    });
    expect(warnings()).toEqual([]);
  });

  it('reads the owners once however many links are dead', async () => {
    read.mockImplementation((hash) =>
      Promise.resolve(hash === 'AliveHash1' ? 'ALIVE' : 'DEAD'),
    );
    const { service, warnings, findMembers } = setup([
      channel('a', 'DeadHash01'),
      channel('b', 'DeadHash02'),
      channel('c', 'AliveHash1'),
    ]);
    await service.checkWorkspace('w', NOW);
    expect(warnings()).toHaveLength(2);
    expect(findMembers).toHaveBeenCalledTimes(1);
    expect(findMembers.mock.calls[0][0].where).toEqual({
      workspaceId: 'w',
      isHidden: false,
      role: 'owner',
    });
  });

  it('distrusts a pass in which every link looks dead', async () => {
    read.mockResolvedValue('DEAD');
    const { service, warnings } = setup(
      ['a', 'b', 'c'].map((id) => channel(id, `DeadHash0${id}`)),
    );
    await service.checkWorkspace('w', NOW);
    expect(warnings()).toEqual([]);
  });

  it('stops reading when its minute is over', async () => {
    const clock = jest.spyOn(Date, 'now');
    let time = +NOW;
    clock.mockImplementation(() => time);
    read.mockImplementation(() => {
      time += 61_000;
      return Promise.resolve('ALIVE');
    });
    const { service } = setup([
      channel('a', 'FirstHash1'),
      channel('b', 'SecondHash'),
    ]);
    await expect(service.checkWorkspace('w', NOW)).resolves.toEqual({
      checked: 1,
      dead: 0,
    });
    clock.mockRestore();
  });

  it('warns once a week and never fails the sync that runs it', async () => {
    read.mockResolvedValue('DEAD');
    const { service, warnings } = setup([channel('a', 'DeadHash01')]);
    await service.checkWorkspace('w', NOW);
    await service.checkWorkspace('w', new Date(+NOW + 24 * 3_600_000));
    await service.checkWorkspace('w', new Date(+NOW + 7 * 24 * 3_600_000));
    const keys = warnings().map((row) => row.sourceKey as string);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    read.mockRejectedValue(new Error('boom'));
    await expect(service.checkWorkspace('w', NOW)).resolves.toEqual({
      checked: 0,
      dead: 0,
    });
  });
});
