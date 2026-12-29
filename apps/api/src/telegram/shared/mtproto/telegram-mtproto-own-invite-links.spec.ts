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
        if (adminsError === 'OWNER_TWO') {
          const other = new Api.User({
            id: BigInt(200) as never,
            accessHash: BigInt(201) as never,
            firstName: 'Other',
          });
          return Promise.resolve({
            admins: [
              { adminId: self.id, invitesCount: 1, revokedInvitesCount: 0 },
              { adminId: other.id, invitesCount: 1, revokedInvitesCount: 0 },
            ],
            users: [self, other],
          });
        }
        if (adminsError === 'OWNER')
          return Promise.resolve({
            admins: [
              { adminId: self.id, invitesCount: 2, revokedInvitesCount: 1 },
            ],
            users: [self],
          });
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
  return { collect, requestedAdmins, session, client };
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

  it('does not request invite admins after the self lookup times out', async () => {
    const { collect, session } = connect(() =>
      Promise.resolve({ invites: [], users: [], count: 0 }),
    );
    const previous = session.invoke.getMockImplementation()!;
    session.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser)
        return Promise.reject(new Error('Telegram self lookup timed out'));
      return previous(request);
    });
    await expect(collect()).rejects.toThrow('timed out');
    expect(
      session.invoke.mock.calls.filter(
        ([request]) => request instanceof Api.messages.GetAdminsWithInvites,
      ),
    ).toHaveLength(0);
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

  it('preserves the successful branch without further reads after a timeout', async () => {
    const { collect, session } = connect((revoked) =>
      revoked
        ? Promise.reject(new Error('Telegram invite-link page timed out'))
        : Promise.resolve({
            invites: [ownLink('https://t.me/+own')],
            users: [],
            count: 1,
          }),
    );
    const result = await collect();
    expect(result.links.map((link) => link.url)).toEqual(['https://t.me/+own']);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
    const calls = session.invoke.mock.calls;
    const stoppedAt = calls.findIndex(
      ([request]) =>
        request instanceof Api.messages.GetExportedChatInvites &&
        request.revoked,
    );
    expect(stoppedAt).toBeGreaterThanOrEqual(0);
    expect(
      calls
        .slice(stoppedAt + 1)
        .filter(
          ([request]) => request instanceof Api.messages.GetChatInviteImporters,
        ),
    ).toHaveLength(0);
  });

  it('does not fetch another page in a parallel branch after a timeout', async () => {
    let timedOut = false;
    let readsAfterTimeout = 0;
    const { collect } = connect((revoked) => {
      if (revoked) {
        timedOut = true;
        return Promise.reject(new Error('Telegram invite-link page timed out'));
      }
      if (timedOut) readsAfterTimeout += 1;
      return Promise.resolve({
        invites: [ownLink('https://t.me/+first')],
        users: [],
        count: 2,
      });
    });
    const result = await collect();
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+first',
    );
    expect(readsAfterTimeout).toBe(0);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
  });

  it('continues paging without a creator photo when the photo download times out', async () => {
    let activePages = 0;
    const creator = new Api.User({
      id: BigInt(101) as never,
      self: true,
      firstName: 'Admin',
    });
    const { collect, session } = connect((revoked) => {
      if (revoked) return Promise.resolve({ invites: [], users: [], count: 0 });
      activePages += 1;
      return Promise.resolve({
        invites: [
          ownLink(
            activePages === 1 ? 'https://t.me/+first' : 'https://t.me/+second',
          ),
        ],
        users: [creator],
        count: 2,
      });
    });
    session.downloadProfilePhoto.mockRejectedValue(
      new Error('Telegram profile photo download timed out'),
    );
    const result = await collect();
    expect(result.links.map((link) => link.url)).toEqual([
      'https://t.me/+first',
      'https://t.me/+second',
    ]);
    expect(result.links[0]?.creatorPhotoUrl).toBeNull();
    expect(result.warnings).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
    expect(activePages).toBe(2);
  });

  it('stops reading after a creator photo hits FLOOD_WAIT', async () => {
    const creator = new Api.User({ id: BigInt(101) as never, self: true });
    let activePages = 0;
    const { collect, session } = connect((revoked) => {
      if (revoked) return Promise.resolve({ invites: [], users: [], count: 0 });
      activePages += 1;
      return Promise.resolve({
        invites: [ownLink('https://t.me/+first')],
        users: [creator],
        count: 2,
      });
    });
    session.downloadProfilePhoto.mockRejectedValue(
      telegramError('FLOOD_WAIT_42'),
    );
    const result = await collect();
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+first',
    );
    expect(result.links[0]?.creatorPhotoObserved).toBe(false);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^FLOOD_WAIT_42/)]),
    );
    expect(activePages).toBe(1);
  });

  it('keeps completed links when the final admin photo times out', async () => {
    const { collect, session } = connect((revoked) =>
      Promise.resolve({
        invites: revoked ? [] : [ownLink('https://t.me/+kept')],
        users: [],
        count: revoked ? 0 : 1,
      }),
    );
    session.downloadProfilePhoto.mockRejectedValue(
      new Error('Telegram profile photo download timed out'),
    );
    const result = await collect();
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+kept',
    );
    expect(result.warnings).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
  });

  it('stops the owner read after one branch times out and keeps earlier links', async () => {
    let timedOut = false;
    let readsAfterTimeout = 0;
    const { collect, session } = connect((revoked) => {
      if (revoked) {
        timedOut = true;
        return Promise.reject(new Error('Telegram invite-link page timed out'));
      }
      if (timedOut) readsAfterTimeout += 1;
      return Promise.resolve({
        invites: [ownLink('https://t.me/+first')],
        users: [],
        count: 2,
      });
    }, 'OWNER');
    const result = await collect();
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+first',
    );
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT:.*exported chat invites/)]),
    );
    expect(readsAfterTimeout).toBe(0);
    const calls = session.invoke.mock.calls;
    const stoppedAt = calls.findIndex(
      ([request]) =>
        request instanceof Api.messages.GetExportedChatInvites &&
        request.revoked,
    );
    expect(
      calls
        .slice(stoppedAt + 1)
        .filter(
          ([request]) => request instanceof Api.messages.GetChatInviteImporters,
        ),
    ).toHaveLength(0);
  });

  it('reports the owner pending-counter timeout to the caller', async () => {
    const { collect } = connect(
      () => Promise.resolve({ invites: [], users: [], count: 0 }),
      'OWNER',
      new Error('Telegram pending join requests lookup timed out'),
    );
    const result = await collect();
    expect(result.pendingJoinRequestsCount).toBeNull();
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
  });

  it('continues to the next admin when their photo times out', async () => {
    const { collect, session } = connect(
      (revoked) =>
        Promise.resolve({
          invites: revoked ? [] : [ownLink('https://t.me/+kept')],
          users: [],
          count: revoked ? 0 : 1,
        }),
      'OWNER_TWO',
    );
    session.downloadProfilePhoto.mockImplementation((user: Api.User) =>
      String(user.id) === '200'
        ? Promise.reject(new Error('Telegram profile photo download timed out'))
        : Promise.resolve(undefined),
    );
    const result = await collect();
    expect(result.links.map((link) => link.url)).toContain(
      'https://t.me/+kept',
    );
    expect(result.warnings).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^INVITE_READ_TIMEOUT/)]),
    );
  });

  it('skips all remaining photos in the pass after the first photo timeout', async () => {
    const { collect, session } = connect(
      (revoked) => Promise.resolve({
        invites: revoked ? [] : [ownLink('https://t.me/+kept')],
        users: [],
        count: revoked ? 0 : 1,
      }),
      'OWNER_TWO',
    );
    session.downloadProfilePhoto.mockRejectedValue(
      new Error('Telegram profile photo download timed out'),
    );
    const result = await collect();
    expect(result.links).toHaveLength(1);
    expect(session.downloadProfilePhoto).toHaveBeenCalledTimes(1);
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

  it('reports a timeout of the pending join requests count', async () => {
    const { collect, client } = connect(
      () => Promise.resolve({ invites: [], users: [], count: 0 }),
      'CHAT_ADMIN_REQUIRED',
      new Error('Telegram pending join requests lookup timed out'),
    );
    const photo = jest.spyOn(client, 'getInviteAdminPhotoUrl');

    const result = await collect();

    expect(result.pendingJoinRequestsCount).toBeNull();
    expect(result.warnings).toEqual([
      expect.stringMatching(/^INVITE_READ_TIMEOUT/),
    ]);
    expect(photo).not.toHaveBeenCalled();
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
