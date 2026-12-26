import { Api } from 'telegram';
import { TelegramMtprotoClient } from './telegram-mtproto.client';

const telegramError = (errorMessage: string) =>
  Object.assign(new Error(`${errorMessage} (caused by messages.*)`), {
    errorMessage,
  });

const ownLink = (link: string, revoked = false) => ({
  link,
  adminId: '101',
  date: 1_700_000_000,
  usage: 2,
  revoked,
});

type OwnPage = (revoked: boolean) => Promise<unknown>;

/** A channel where the connected account is an admin but not the owner. */
function connect(
  ownPage: OwnPage,
  adminsError = 'CHAT_ADMIN_REQUIRED',
  pendingError?: Error,
) {
  const requestedAdmins: string[] = [];
  const self = new Api.User({
    id: BigInt(101) as never,
    self: true,
    firstName: 'Admin',
  });
  const channel = new Api.Channel({
    id: BigInt(1) as never,
    title: 'Channel',
    photo: new Api.ChatPhotoEmpty(),
    date: 0,
    adminRights: new Api.ChatAdminRights({ inviteUsers: true }),
  });
  const session = {
    getEntity: jest.fn().mockResolvedValue(channel),
    getMe: jest.fn().mockResolvedValue(self),
    downloadProfilePhoto: jest.fn().mockResolvedValue(undefined),
    invoke: jest.fn((request: unknown) => {
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return Promise.reject(telegramError(adminsError));
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        requestedAdmins.push((request.adminId as Api.InputUserSelf).className);
        return ownPage(Boolean(request.revoked));
      }
      if (
        pendingError &&
        request instanceof Api.messages.GetChatInviteImporters
      ) {
        return Promise.reject(pendingError);
      }
      return Promise.resolve({ users: [], participants: [], count: 0 });
    }),
  };
  const client = new TelegramMtprotoClient();
  jest.spyOn(client, 'createClient').mockResolvedValue(session as never);
  jest.spyOn(client, 'closeClient').mockResolvedValue();
  const collect = () =>
    client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@channel',
    });
  return { collect, requestedAdmins };
}

describe('invite links of an admin without owner rights', () => {
  it('records when Telegram read each page of invite counters', async () => {
    let responseAt = 0;
    const { collect } = connect((revoked) => {
      responseAt = Date.now();
      return Promise.resolve({ invites: [ownLink(`https://t.me/+own-${revoked}`, revoked)], users: [], count: 1 });
    });
    const result = await collect();
    const link = result.links[result.links.length - 1]!;
    expect(link.requestedReadStartedAt?.getTime()).toBeLessThanOrEqual(responseAt);
    expect(link.requestedReadFinishedAt?.getTime()).toBeGreaterThanOrEqual(responseAt);
    expect(link.joinedReadStartedAt?.getTime()).toBeLessThanOrEqual(responseAt);
    expect(link.joinedReadFinishedAt?.getTime()).toBeGreaterThanOrEqual(responseAt);
  });
  it('collects own links as a partial result', async () => {
    const { collect, requestedAdmins } = connect((revoked) =>
      Promise.resolve({
        invites: [ownLink(`https://t.me/+own-${revoked}`, revoked)],
        users: [],
        count: 1,
      }),
    );

    const result = await collect();

    expect(result.scope).toBe('PARTIAL_ADMINS');
    expect(result.expectedTotalLinks).toBeNull();
    expect(result.links.map((link) => link.url)).toEqual([
      'https://t.me/+own-false',
      'https://t.me/+own-true',
    ]);
    expect(result.admins).toEqual([
      expect.objectContaining({
        telegramUserId: '101',
        activeLinksCount: 1,
        revokedLinksCount: 1,
      }),
    ]);
    expect(requestedAdmins).toEqual(['InputUserSelf', 'InputUserSelf']);
  });

  it('keeps the links it read and reports the rate limit of the other list', async () => {
    const { collect } = connect((revoked) =>
      revoked
        ? Promise.reject(telegramError('FLOOD_WAIT_30'))
        : Promise.resolve({
            invites: [ownLink('https://t.me/+own')],
            users: [],
            count: 1,
          }),
    );

    const result = await collect();

    expect(result.scope).toBe('PARTIAL_ADMINS');
    expect(result.links).toHaveLength(1);
    expect(result.warnings).toEqual([expect.stringMatching(/^FLOOD_WAIT_30:/)]);
  });

  it('reports a rate limit of the pending join requests count', async () => {
    // GramJS flood errors carry the wait only in `seconds`.
    const { collect } = connect(
      () => Promise.resolve({ invites: [], users: [], count: 0 }),
      'CHAT_ADMIN_REQUIRED',
      Object.assign(telegramError('FLOOD'), { seconds: 42 }),
    );

    const result = await collect();

    expect(result.pendingJoinRequestsCount).toBeNull();
    expect(result.warnings).toEqual([expect.stringMatching(/^FLOOD_WAIT_42:/)]);
  });

  it('stays an error when Telegram also refuses the own links', async () => {
    const { collect } = connect(() =>
      Promise.reject(telegramError('CHAT_ADMIN_REQUIRED')),
    );

    await expect(collect()).rejects.toMatchObject({
      errorMessage: 'CHAT_ADMIN_REQUIRED',
    });
  });

  it('does not treat other creator-list failures as a limited admin', async () => {
    const { collect, requestedAdmins } = connect(
      () => Promise.resolve({ invites: [], users: [], count: 0 }),
      'CHANNEL_PRIVATE',
    );

    await expect(collect()).rejects.toMatchObject({
      errorMessage: 'CHANNEL_PRIVATE',
    });
    expect(requestedAdmins).toEqual([]);
  });
});
