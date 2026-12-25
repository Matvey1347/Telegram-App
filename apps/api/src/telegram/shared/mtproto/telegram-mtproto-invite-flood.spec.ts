import { Api } from 'telegram';
import { TelegramMtprotoClient } from './telegram-mtproto.client';

const user = (id: number) =>
  new Api.User({
    id: BigInt(id) as never,
    accessHash: BigInt(id) as never,
    self: id === 101,
    firstName: `A${id}`,
  });

/** An owner's view of a channel whose links belong to three administrators. */
function owner(page: (call: number) => unknown) {
  const seen: string[] = [];
  let pages = 0;
  const session = {
    getEntity: jest.fn().mockResolvedValue(
      new Api.Channel({
        id: BigInt(1) as never,
        title: 'Channel',
        photo: new Api.ChatPhotoEmpty(),
        date: 0,
        creator: true,
      }),
    ),
    getMe: jest.fn().mockResolvedValue(user(101)),
    downloadProfilePhoto: jest.fn().mockResolvedValue(undefined),
    getInputEntity: jest.fn().mockResolvedValue(new Api.InputUserSelf()),
    invoke: jest.fn((request: { className: string }) => {
      seen.push(request.className);
      if (request instanceof Api.messages.GetAdminsWithInvites)
        return Promise.resolve({
          users: [101, 102, 103].map(user),
          admins: [101, 102, 103].map((id) => ({
            adminId: id,
            invitesCount: 1,
            revokedInvitesCount: 0,
          })),
        });
      if (request instanceof Api.messages.GetExportedChatInvites) {
        const call = ++pages;
        return Promise.resolve().then(() => page(call));
      }
      return Promise.resolve({ users: [], participants: [], count: 0 });
    }),
  };
  const client = new TelegramMtprotoClient();
  jest.spyOn(client, 'createClient').mockResolvedValue(session as never);
  jest.spyOn(client, 'closeClient').mockResolvedValue();
  return {
    seen,
    collect: () =>
      client.getAllChannelInviteLinks({
        apiId: '1',
        apiHash: 'h',
        session: 's',
        channelRef: '@c',
      }),
  };
}

const flood = () => {
  throw new Error(
    'A wait of 900 seconds is required (caused by messages.GetExportedChatInvites)',
  );
};
const pagesRead = (seen: string[]) =>
  seen.filter((name) => name.includes('GetExportedChatInvites')).length;

describe('invite-link collection under a Telegram rate limit', () => {
  it('sends nothing more after the first refused administrator', async () => {
    const { collect, seen } = owner(flood);
    await expect(collect()).rejects.toThrow('FLOOD_WAIT_900');
    expect(pagesRead(seen)).toBe(2);
    expect(seen.some((name) => name.includes('GetChatInviteImporters'))).toBe(
      false,
    );
  });

  it('keeps links read before the limit and reports a partial result', async () => {
    const { collect, seen } = owner((call) =>
      call > 2
        ? flood()
        : {
            count: call === 1 ? 1 : 0,
            users: [],
            invites:
              call === 1
                ? [
                    {
                      link: 'https://t.me/+fixture_1',
                      adminId: '101',
                      date: 50,
                      usage: 1,
                    },
                  ]
                : [],
          },
    );
    const result = await collect();
    expect(result.links).toHaveLength(1);
    expect(result).toMatchObject({
      scope: 'PARTIAL_ADMINS',
      pendingJoinRequestsCount: null,
    });
    expect(result.warnings.join()).toContain('FLOOD_WAIT_900');
    expect(pagesRead(seen)).toBeLessThanOrEqual(5);
  });
});
