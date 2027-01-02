import { readFileSync } from 'fs';
import { join } from 'path';
import { PromosService } from './promos.service';

describe('PromosService.findAll', () => {
  it('selects the Telegram post and creator summary without binary image data', async () => {
    type PromoListQuery = {
      where: { workspaceId: string };
      select: Record<string, unknown>;
    };
    let findOperation: PromoListQuery | undefined;
    const findMany = jest.fn((value: PromoListQuery) => {
      findOperation = value;
      return Promise.resolve([]);
    });
    const prisma = {
      promo: {
        findMany,
        count: jest.fn(),
      },
      $transaction: jest.fn().mockResolvedValue([[], 0]),
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const service = new PromosService(
      prisma as never,
      workspaceService as never,
      {} as never,
    );

    await expect(service.findAll('user-1')).resolves.toMatchObject({
      items: [],
      pagination: { totalItems: 0 },
    });

    if (!findOperation) throw new Error('Expected promo list query');
    expect(findOperation.where).toEqual(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        AND: [
          {
            OR: [
              { telegramChannelId: null },
              {
                telegramChannel: {
                  workspaceId: 'workspace-1',
                  archivedAt: null,
                },
              },
            ],
          },
        ],
      }),
    );
    expect(findOperation.select).toHaveProperty('text', true);
    expect(findOperation.select).toHaveProperty('mediaItems', true);
    expect(findOperation.select).toHaveProperty('previewText', true);
    expect(findOperation.select).toHaveProperty('previewImageUrl', true);
    expect(findOperation.select).not.toHaveProperty('imageData');
    expect(findOperation.select).toHaveProperty('createdByUser', {
      select: { id: true, name: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('returns the compact creative preview and resolved assigned-member avatar', async () => {
    const item = {
      id: 'promo-1',
      previewText: 'Saved creative opening',
      icon: null,
      assignedMember: {
        id: 'member-1',
        avatarIcon: {
          id: 'avatar-1',
          type: 'image',
          name: 'Member avatar',
          imageUrl: 'https://cdn.test/member.jpg',
        },
      },
    };
    const prisma = {
      promo: {
        findMany: jest.fn().mockResolvedValue([item]),
        count: jest.fn().mockResolvedValue(1),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    const result = await service.findAll('user-1');

    expect(result.items[0]).toMatchObject({
      previewText: 'Saved creative opening',
      assignedMember: {
        avatarPresentation: {
          type: 'image',
          id: 'avatar-1',
          url: 'https://cdn.test/member.jpg',
        },
      },
    });
  });

  it("falls back to the client's own Telegram photo when no CRM peer is linked", async () => {
    const own = 'data:image/webp;base64,AAAA';
    const item = {
      id: 'promo-1',
      icon: null,
      assignedMember: null,
      advertiser: {
        id: 'client-1',
        displayName: '@client',
        telegramPhotoUrl: own,
        crmPeers: [],
      },
    };
    let select: unknown;
    const findMany = jest.fn((query: { select: unknown }) => {
      select = query.select;
      return Promise.resolve([item]);
    });
    const service = new PromosService(
      {
        promo: { findMany, count: jest.fn().mockResolvedValue(1) },
        $transaction: (operations: Array<Promise<unknown>>) =>
          Promise.all(operations),
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    const result = await service.findAll('user-1');

    expect(result.items[0].advertiser).toEqual({
      id: 'client-1',
      displayName: '@client',
      photoUrl: own,
    });
    expect(select).toHaveProperty('advertiser.select.telegramPhotoUrl', true);
  });

  it('searches compact promo pages by text, status, and channel with one shared predicate', async () => {
    let findWhere: unknown;
    let countWhere: unknown;
    const prisma = {
      promo: {
        findMany: jest.fn((query: { where: unknown }) => {
          findWhere = query.where;
          return Promise.resolve([]);
        }),
        count: jest.fn((query: { where: unknown }) => {
          countWhere = query.where;
          return Promise.resolve(0);
        }),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    await service.findAll('user-1', { search: 'draft' });

    expect(findWhere).toBe(countWhere);
    expect(JSON.stringify(findWhere)).toContain('"workspaceId":"workspace-1"');
    expect(JSON.stringify(findWhere)).toContain('"text"');
    expect(JSON.stringify(findWhere)).toContain('"status":{"in":["draft"]}');
    expect(JSON.stringify(findWhere)).toContain('"telegramChannel"');
  });

  it('uses one workspace-scoped filter for client promos and their count', async () => {
    const prisma = {
      promo: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest
          .fn()
          .mockResolvedValue('workspace-client'),
      } as never,
      {} as never,
    );
    await service.findAll('user', { isClient: 'true' });
    const where = {
      workspaceId: 'workspace-client',
      archivedAt: null,
      isClient: true,
    };
    expect(prisma.promo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(where),
      }),
    );
    expect(prisma.promo.count).toHaveBeenCalledWith({
      where: expect.objectContaining(where),
    });
  });

  it('filters promos by every channel selected in the Ads scope', async () => {
    let findWhere: Record<string, unknown> | undefined;
    const prisma = {
      promo: {
        findMany: jest.fn((query: { where: Record<string, unknown> }) => {
          findWhere = query.where;
          return Promise.resolve([]);
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn((operations: Array<Promise<unknown>>) =>
        Promise.all(operations),
      ),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    await service.findAll('user-1', {
      telegramChannelIds: 'channel-1,channel-2',
    });

    expect(findWhere?.AND).toContainEqual({
      OR: [
        { telegramChannelId: { in: ['channel-1', 'channel-2'] } },
        { telegramChannelId: null },
      ],
    });
  });
});

describe('PromosService.create', () => {
  it('stores reusable Telegram media and buttons without selecting a link', async () => {
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
      telegramInviteLink: {
        findFirst: jest.fn().mockResolvedValue({ id: 'link-1' }),
      },
      icon: { findFirst: jest.fn() },
      promo: {
        create: jest.fn().mockResolvedValue({ id: 'promo-1', icon: null }),
      },
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveAssignedMemberId: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          assignedMemberId: 'member-1',
        }),
      } as never,
      {} as never,
    );
    await service.create('user-1', {
      telegramChannelId: 'channel-1',
      title: 'Reusable promo',
      text: 'Join {{invite_link}}',
      imageUrls: ['https://cdn.test/photo.jpg'],
      mediaItems: [{ kind: 'PHOTO', url: 'https://cdn.test/photo.jpg' }],
      buttonRows: [
        [{ text: 'Join', url: '{{invite_link}}', style: 'primary' }],
      ],
      isClient: true,
    });
    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'channel-1',
        workspaceId: 'workspace-1',
        archivedAt: null,
      },
      select: { id: true },
    });
    expect(prisma.telegramInviteLink.findFirst).not.toHaveBeenCalled();
    expect(prisma.promo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          text: 'Join {{invite_link}}',
          previewText: 'Join {{invite_link}}',
          previewImageUrl: 'https://cdn.test/photo.jpg',
          isClient: true,
          mediaItems: [{ kind: 'PHOTO', url: 'https://cdn.test/photo.jpg' }],
        }),
      }),
    );
  });

  it('creates a client promo without a channel and without a channel lookup', async () => {
    const prisma = {
      telegramChannel: { findFirst: jest.fn() },
      icon: { findFirst: jest.fn() },
      promo: {
        create: jest.fn().mockResolvedValue({ id: 'promo-1', icon: null }),
      },
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveAssignedMemberId: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          assignedMemberId: null,
        }),
      } as never,
      {} as never,
    );
    await service.create('user-1', { title: 'Client promo', isClient: true });
    expect(prisma.telegramChannel.findFirst).not.toHaveBeenCalled();
    const data = prisma.promo.create.mock.calls[0][0].data;
    expect(data.telegramChannelId ?? null).toBeNull();
    expect(data).toMatchObject({ title: 'Client promo', isClient: true });
  });

  it('rejects a channel outside the workspace without creating a client promo', async () => {
    const prisma = {
      telegramChannel: { findFirst: jest.fn().mockResolvedValue(null) },
      promo: { create: jest.fn() },
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveAssignedMemberId: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          assignedMemberId: null,
        }),
      } as never,
      {} as never,
    );
    await expect(
      service.create('user', {
        telegramChannelId: 'other-channel',
        title: 'Client',
        isClient: true,
      }),
    ).rejects.toThrow('Telegram channel not found');
    expect(prisma.promo.create).not.toHaveBeenCalled();
  });
});

/** An edit re-reads the promo under a row lock and writes it in one transaction. */
function withTransaction<T extends { promo: { findFirst: jest.Mock } }>(
  prisma: T,
) {
  const tx = {
    ...prisma,
    promo: { ...prisma.promo, findUniqueOrThrow: prisma.promo.findFirst },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
  };
  return { ...tx, $transaction: (run: (db: typeof tx) => unknown) => run(tx) };
}

describe('PromosService.update', () => {
  it('reassigns the channel without rewriting the creative or its saved link', async () => {
    const oldUrl = 'https://t.me/+old-channel';
    const existing = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      defaultInviteLinkId: 'legacy',
      defaultInviteLink: { url: oldUrl },
      text: `Join ${oldUrl} or https://example.test`,
      plainText: `Join ${oldUrl}`,
      formattedHtml: `<a href="${oldUrl}">Join</a>`,
      buttonRows: [
        [
          { text: 'Join', url: oldUrl },
          { text: 'Website', url: 'https://example.test' },
        ],
      ],
      icon: null,
      assignedMember: null,
    };
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel-2' }),
      },
      promo: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({
          ...existing,
          telegramChannelId: 'channel-2',
          defaultInviteLinkId: null,
        }),
      },
    };
    const service = new PromosService(
      withTransaction(prisma) as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    await service.update('user', 'promo-1', { telegramChannelId: 'channel-2' });
    const data = prisma.promo.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ telegramChannelId: 'channel-2' });
    for (const key of [
      'text',
      'plainText',
      'formattedHtml',
      'buttonRows',
      'defaultInviteLinkId',
    ])
      expect((data as Record<string, unknown>)[key]).toBeUndefined();
  });

  it('moves an existing promo to the client category without looking up or changing its historical link', async () => {
    const existing = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      defaultInviteLinkId: 'historical-link',
      icon: null,
      assignedMember: null,
    };
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
      telegramInviteLink: { findFirst: jest.fn() },
      promo: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ ...existing, isClient: true }),
      },
    };
    const service = new PromosService(
      withTransaction(prisma) as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    await expect(
      service.update('user', 'promo-1', { isClient: true }),
    ).resolves.toMatchObject({
      isClient: true,
      defaultInviteLinkId: 'historical-link',
    });
    expect(prisma.telegramInviteLink.findFirst).not.toHaveBeenCalled();
    expect(prisma.promo.update.mock.calls[0][0].data).not.toHaveProperty(
      'defaultInviteLinkId',
    );
    expect(prisma.promo.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          id: 'promo-1',
        }),
      }),
    );
  });
});

describe('PromosService.update without a channel', () => {
  it('clears the channel of an existing promo without a channel lookup', async () => {
    const existing = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      defaultInviteLinkId: null,
      defaultInviteLink: null,
      text: 'Hello',
      plainText: null,
      formattedHtml: null,
      buttonRows: [],
      icon: null,
      assignedMember: null,
    };
    const prisma = {
      telegramChannel: { findFirst: jest.fn() },
      promo: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest
          .fn()
          .mockResolvedValue({ ...existing, telegramChannelId: null }),
      },
    };
    const service = new PromosService(
      withTransaction(prisma) as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    await service.update('user', 'promo-1', { telegramChannelId: null });
    expect(prisma.telegramChannel.findFirst).not.toHaveBeenCalled();
    expect(prisma.promo.update.mock.calls[0][0].data).toMatchObject({
      telegramChannelId: null,
    });
  });

  it('keeps a channel-less promo channel-less when other fields change', async () => {
    const existing = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      telegramChannelId: null,
      defaultInviteLinkId: null,
      defaultInviteLink: null,
      text: 'Hello',
      plainText: null,
      formattedHtml: null,
      buttonRows: [],
      icon: null,
      assignedMember: null,
    };
    const prisma = {
      telegramChannel: { findFirst: jest.fn() },
      promo: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ ...existing, title: 'New' }),
      },
    };
    const service = new PromosService(
      withTransaction(prisma) as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    await service.update('user', 'promo-1', { title: 'New' });
    expect(prisma.telegramChannel.findFirst).not.toHaveBeenCalled();
    expect(prisma.promo.update.mock.calls[0][0].data).not.toHaveProperty(
      'telegramChannelId',
    );
  });
});

describe('PromosService.findOne', () => {
  it('finds a promo without a channel or with an active channel of the workspace', async () => {
    const prisma = {
      promo: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'promo-1',
          icon: null,
          assignedMember: null,
        }),
      },
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    await service.findOne('user-1', 'promo-1');
    expect(prisma.promo.findFirst.mock.calls[0][0].where).toEqual({
      id: 'promo-1',
      workspaceId: 'workspace-1',
      OR: [
        { telegramChannelId: null },
        { telegramChannel: { workspaceId: 'workspace-1', archivedAt: null } },
      ],
    });
  });

  it('uses a compact channel relation so unrelated channel schema fields cannot break promo editing', async () => {
    let capturedQuery:
      | {
          select?: { telegramChannel?: unknown };
          include?: unknown;
        }
      | undefined;
    const prisma = {
      promo: {
        findFirst: jest.fn(
          (query: {
            select?: { telegramChannel?: unknown };
            include?: unknown;
          }) => {
            capturedQuery = query;
            return Promise.resolve({
              id: 'promo-1',
              icon: null,
              assignedMember: null,
            });
          },
        ),
      },
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );

    await service.findOne('user-1', 'promo-1');

    expect(capturedQuery?.select?.telegramChannel).toEqual({
      select: { id: true, title: true, username: true, photoUrl: true },
    });
    expect(capturedQuery).not.toHaveProperty('include');
  });
});

describe('PromosService.uploadPromoImage content validation', () => {
  const config = {
    get: (key: string) =>
      ({ B2_KEY_ID: 'k', B2_APP_KEY: 'a', B2_BUCKET_NAME: 'b' })[key],
  };
  const make = () =>
    new PromosService({} as never, {} as never, config as never);
  const file = (buffer: Buffer, name: string, mimetype: string) =>
    ({ buffer, size: buffer.length, originalname: name, mimetype }) as never;

  afterEach(() => jest.restoreAllMocks());

  it('rejects HTML/SVG bytes with a forged image MIME before any B2 call', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    for (const body of ['<html><script>1</script></html>', '<svg/>']) {
      await expect(
        make().uploadPromoImage(file(Buffer.from(body), 'x.png', 'image/png')),
      ).rejects.toThrow('Unsupported image content');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['pixel.png', 'image/png', 'png'],
    ['pixel.jpg', 'image/jpeg', 'jpg'],
    ['pixel.webp', 'image/webp', 'webp'],
  ])(
    'stores real %s with server type and serves it by public link (in-memory B2)',
    async (name, mime, ext) => {
      const stored = new Map<string, { type: string; body: Buffer }>();
      jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
        const url = input as string;
        const ok = (body: unknown) =>
          Promise.resolve({
            ok: true,
            json: () => Promise.resolve(body),
          } as Response);
        if (url.includes('authorize'))
          return ok({
            apiUrl: 'https://api.test',
            authorizationToken: 't',
            downloadUrl: 'https://dl.test',
            accountId: 'acc',
          });
        if (url.includes('list_buckets'))
          return ok({ buckets: [{ bucketId: 'id', bucketName: 'b' }] });
        if (url.includes('get_upload_url'))
          return ok({ uploadUrl: 'https://up.test', authorizationToken: 'u' });
        if (url === 'https://up.test') {
          const h = init?.headers as Record<string, string>;
          stored.set(decodeURIComponent(h['X-Bz-File-Name']), {
            type: h['Content-Type'],
            body: Buffer.from(init?.body as Uint8Array),
          });
          return ok({});
        }
        const object = stored.get(url.replace('https://dl.test/file/b/', ''));
        return Promise.resolve({
          ok: !!object,
          headers: new Headers({ 'content-type': object?.type ?? '' }),
          arrayBuffer: () => Promise.resolve(object?.body),
        } as unknown as Response);
      });
      const bytes = readFileSync(
        join(__dirname, '../../../common/security/__fixtures__', name),
      );
      // forged client name and MIME are ignored
      const url = await make().uploadPromoImage(
        file(bytes, 'evil.html', 'text/html'),
      );
      expect(url).toMatch(new RegExp(`\\.${ext}$`));
      const res = await fetch(url);
      expect(res.headers.get('content-type')).toBe(mime);
      expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
    },
  );
});

describe('PromosService.update', () => {
  it('writes the leads fields only when the edit carries them', async () => {
    const stored = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      title: 'Old',
      isLeads: true,
      isClient: false,
      advertiserId: null,
      leadTypes: ['крипта'],
      buttonRows: null,
      mediaItems: [],
      imageUrls: [],
    };
    const update = jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...stored, ...args.data }),
    );
    const prisma = {
      promo: {
        findFirst: jest.fn().mockResolvedValue(stored),
        findUniqueOrThrow: jest.fn().mockResolvedValue(stored),
        findMany: jest.fn().mockResolvedValue([]),
        update,
      },
      promoLeadType: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
      $transaction: (run: (tx: unknown) => unknown) => run(prisma),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
    );
    const written = async (dto: object) => {
      await service.update('user-1', 'promo-1', dto);
      return update.mock.calls.at(-1)![0].data;
    };

    const rename = await written({ title: 'New' });
    // Prisma leaves an `undefined` field as it is.
    expect(rename.isLeads).toBeUndefined();
    expect(rename.leadTypes).toBeUndefined();
    expect(await written({ leadTypes: ['игры'] })).toMatchObject({
      leadTypes: ['игры'],
    });
    expect(await written({ isLeads: false })).toMatchObject({
      isLeads: false,
      leadTypes: [],
    });
  });
});

describe('a promo keeps a post or the reason it has none', () => {
  const media = [{ kind: 'PHOTO', url: 'https://cdn.test/1.jpg' }];
  const run = (stored: Record<string, unknown> = {}) => {
    const row = {
      id: 'promo-1',
      workspaceId: 'workspace-1',
      title: 'Promo',
      isLeads: false,
      isClient: false,
      leadTypes: [],
      text: '',
      imageData: null,
      imageUrls: [],
      mediaItems: [],
      buttonRows: [],
      ...stored,
    };
    const write = jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...row, ...args.data }),
    );
    const prisma = {
      promo: {
        findFirst: jest.fn().mockResolvedValue(row),
        findUniqueOrThrow: jest.fn().mockResolvedValue(row),
        create: write,
        update: write,
      },
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
      $transaction: (change: (tx: unknown) => unknown) => change(prisma),
    };
    const service = new PromosService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
        resolveAssignedMemberId: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          assignedMemberId: null,
        }),
      } as never,
      {} as never,
    );
    const plan = () => write.mock.calls.at(-1)![0].data.postPlan;
    return {
      created: async (dto: object) => {
        await service.create('user-1', { title: 'Promo', ...dto });
        return plan();
      },
      updated: async (dto: object) => {
        await service.update('user-1', 'promo-1', dto);
        return plan();
      },
    };
  };

  it('saves the answer of a promo without a post, and none for one that gave no answer', async () => {
    const { created } = run();
    expect(await created({ text: '', postPlan: 'NONE' })).toBe('NONE');
    expect(await created({ postPlan: 'LATER' })).toBe('LATER');
    expect(await created({ text: '' })).toBeUndefined();
  });

  it('drops the answer when a post comes with it', async () => {
    const { created } = run();
    expect(await created({ text: 'Post', postPlan: 'NONE' })).toBeNull();
    expect(await created({ mediaItems: media, postPlan: 'NONE' })).toBeNull();
  });

  it('drops the saved answer when an edit brings a post, and keeps it through a rename', async () => {
    const { updated } = run({ postPlan: 'NONE' });
    expect(await updated({ text: 'Post' })).toBeNull();
    expect(await updated({ imageUrls: ['https://cdn.test/1.jpg'] })).toBeNull();
    expect(await updated({ title: 'New' })).toBeUndefined();
    expect(await updated({ postPlan: 'LATER' })).toBe('LATER');
  });

  it('does not accept an answer for a promo whose post stays', async () => {
    expect(
      await run({ text: 'Post' }).updated({ postPlan: 'NONE' }),
    ).toBeNull();
    const pictured = run({ imageData: 'https://cdn.test/old.jpg' });
    expect(await pictured.updated({ postPlan: 'NONE' })).toBeNull();
    expect(
      await pictured.updated({ text: '', imageUrls: [], postPlan: 'NONE' }),
    ).toBe('NONE');
  });
});
