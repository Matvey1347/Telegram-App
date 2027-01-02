import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';

type TagFindInput = { where: { id?: { in: string[] } } };
type TagDeleteInput = { where: { tagId: { in?: string[]; notIn?: string[] } } };

describe('TelegramCrmTagCommandService', () => {
  it('replaces the internal audience tag when adding external to an unlinked conversation', async () => {
    const external = {
      id: 'external',
      name: 'Внеш',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внеш',
    };
    const internal = {
      id: 'internal',
      name: 'Внут',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внут',
    };
    let assigned = [internal];
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'dialog', manualSalesStatus: 'LEADS' }]),
      telegramCrmConversation: {
        findFirst: jest.fn().mockResolvedValue({ contactId: null }),
      },
      telegramAdvertiserTag: {
        findMany: jest.fn(({ where }: TagFindInput) =>
          Promise.resolve(
            [internal, external].filter((tag) => where.id?.in.includes(tag.id)),
          ),
        ),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn(() =>
          Promise.resolve(assigned.map((tag) => ({ tagId: tag.id, tag }))),
        ),
        deleteMany: jest.fn(({ where }: TagDeleteInput) => {
          assigned = assigned.filter((tag) =>
            where.tagId.in
              ? !where.tagId.in.includes(tag.id)
              : (where.tagId.notIn ?? []).includes(tag.id),
          );
          return Promise.resolve({ count: 1 });
        }),
        createMany: jest.fn(() => {
          assigned.push(external);
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const service = new TelegramCrmTagCommandService(
      { $transaction: (work: (db: typeof tx) => unknown) => work(tx) } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );
    const result = await service.setConversationTags('user', 'dialog', {
      tagIds: ['internal', 'external'],
    });
    expect(result.map(({ id }) => id)).toEqual(['external']);
    expect(tx.telegramCrmConversationTagAssignment.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ tagId: 'external', assignedByUserId: 'user' })] }),
    );
  });

  it('replaces the external audience tag when adding internal to an unlinked conversation', async () => {
    const external = {
      id: 'external',
      name: 'Внеш',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: null,
    };
    const external2 = {
      id: 'external2',
      name: 'внеш',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внеш',
    };
    const internal = {
      id: 'internal',
      name: 'Внут',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внут',
    };
    let assigned: Array<typeof internal | typeof external | typeof external2> =
      [external, external2];
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'dialog', manualSalesStatus: null }]),
      telegramCrmConversation: {
        findFirst: jest.fn().mockResolvedValue({ contactId: null }),
      },
      telegramAdvertiserTag: {
        findMany: jest.fn(({ where }: TagFindInput) =>
          Promise.resolve(
            [internal, external, external2].filter((tag) =>
              where.id?.in.includes(tag.id),
            ),
          ),
        ),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn(() =>
          Promise.resolve(assigned.map((tag) => ({ tagId: tag.id, tag }))),
        ),
        deleteMany: jest.fn(({ where }: TagDeleteInput) => {
          assigned = assigned.filter(
            (tag) => !(where.tagId.in ?? []).includes(tag.id),
          );
          return Promise.resolve({ count: 1 });
        }),
        createMany: jest.fn(() => {
          assigned.push(internal);
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const service = new TelegramCrmTagCommandService(
      { $transaction: (work: (db: typeof tx) => unknown) => work(tx) } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        scope: jest.fn().mockResolvedValue({}),
      } as never,
    );
    const result = await service.setConversationTags('user', 'dialog', {
      tagIds: ['internal', 'external', 'external2'],
    });
    expect(result.map(({ id }) => id)).toEqual(['internal']);
  });

  it('replaces internal with external on the linked contact even when it is a lead', async () => {
    const internal = {
      id: 'internal',
      name: 'внут',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внут',
    };
    const external = {
      id: 'external',
      name: 'внеш',
      color: null,
      emoji: null,
      systemKey: null,
      audienceKey: 'внеш',
    };
    let assigned = [internal];
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({ manualSalesStatus: 'LEADS' }),
      },
      telegramAdvertiserTag: {
        findMany: jest.fn(({ where }: TagFindInput) =>
          Promise.resolve(
            [internal, external].filter((tag) => where.id?.in.includes(tag.id)),
          ),
        ),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn(() =>
          Promise.resolve(assigned.map((tag) => ({ tagId: tag.id, tag }))),
        ),
        deleteMany: jest.fn(({ where }: TagDeleteInput) => {
          assigned = assigned.filter((tag) =>
            where.tagId.in
              ? !where.tagId.in.includes(tag.id)
              : (where.tagId.notIn ?? []).includes(tag.id),
          );
          return Promise.resolve({ count: 1 });
        }),
        createMany: jest.fn(() => {
          assigned.push(external);
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    const service = new TelegramCrmTagCommandService(
      {
        $transaction: (work: (db: typeof tx) => unknown) => work(tx),
        telegramAdvertiser: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'contact',
            workspaceId: 'workspace-1',
            ownerMemberId: null,
            archivedAt: null,
          }),
        },
        telegramAdvertiserTag: {
          findMany: jest.fn(() => Promise.resolve(assigned)),
        },
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
    );
    const result = await service.setTags('user', 'contact', {
      tagIds: ['internal', 'external'],
    });
    expect(result.map(({ id }) => id)).toEqual(['external']);
  });

  it('assigns only changed workspace-local tags to an unlinked conversation', async () => {
    const tag = {
      id: 'tag-a', name: 'Preferred', color: null, emoji: null,
      systemKey: null, audienceKey: null,
    };
    const existing = [{ tagId: 'tag-b' }];
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bot-dialog' }]),
      telegramCrmConversation: { findFirst: jest.fn().mockResolvedValue({ contactId: null }) },
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([tag]) },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn().mockResolvedValue(existing),
        deleteMany: jest.fn(async () => { existing.length = 0; }),
        createMany: jest.fn(async ({ data }) => { existing.push(...data.map(({ tagId }) => ({ tagId }))); }),
      },
    };
    const events = { emit: jest.fn() };
    const service = new TelegramCrmTagCommandService({
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    } as never, {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      scope: jest.fn().mockResolvedValue({}),
    } as never, undefined, events as never);

    const request = { tagIds: ['tag-a', 'tag-a'] };
    await expect(service.setConversationTags('user-1', 'bot-dialog', request)).resolves.toEqual([
      expect.objectContaining({ id: 'tag-a', assignmentMode: 'MANUAL' }),
    ]);
    expect(existing).toEqual([{ tagId: 'tag-a' }]);
    await service.setConversationTags('user-1', 'bot-dialog', request);
    tx.telegramAdvertiserTag.findMany.mockResolvedValue([]);
    await expect(service.setConversationTags('user-1', 'bot-dialog', { tagIds: ['foreign'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.telegramCrmConversationTagAssignment.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.telegramCrmConversationTagAssignment.createMany).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it('adds a tag to a dialog without removing the tags it has by now', async () => {
    const row = (id: string) => ({ id, name: id, color: null, emoji: null, systemKey: null, audienceKey: null });
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'dialog' }]),
      telegramCrmConversation: { findFirst: jest.fn().mockResolvedValue({ contactId: null }) },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValueOnce([row('tag-b')]).mockResolvedValueOnce([row('tag-a'), row('tag-b')]),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn().mockResolvedValue([{ tagId: 'tag-a' }]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    const service = new TelegramCrmTagCommandService({
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    } as never, {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      scope: jest.fn().mockResolvedValue({}),
    } as never);

    const assigned = await service.addConversationTags('user-1', 'dialog', { tagIds: ['tag-b'] });
    expect(assigned.map(({ id }) => id)).toEqual(['tag-a', 'tag-b']);
    expect(tx.telegramCrmConversationTagAssignment.deleteMany).not.toHaveBeenCalled();
    expect(tx.telegramCrmConversationTagAssignment.createMany).toHaveBeenCalledWith({
      data: [{ workspaceId: 'workspace-1', conversationId: 'dialog', tagId: 'tag-b', assignedByUserId: 'user-1' }],
      skipDuplicates: true,
    });
  });

  it('adds a tag to the client of a linked dialog and keeps the others', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramCrmConversation: { findFirst: jest.fn().mockResolvedValue({ contactId: 'contact-1', contact: { ownerMemberId: null } }) },
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([{ id: 'tag-b' }]) },
      telegramAdvertiserTagAssignment: { deleteMany: jest.fn(), createMany: jest.fn() },
    };
    const service = new TelegramCrmTagCommandService({
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
      telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue({ id: 'contact-1', workspaceId: 'workspace-1', ownerMemberId: null, archivedAt: null }) },
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([]) },
    } as never, {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      scope: jest.fn().mockResolvedValue({}),
      context: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1', memberId: 'member-1' }),
      can: jest.fn().mockResolvedValue(true),
      requireOwnOrAny: jest.fn(),
    } as never);

    await service.addConversationTags('user-1', 'dialog', { tagIds: ['tag-b'] });
    expect(tx.telegramAdvertiserTagAssignment.createMany).toHaveBeenCalled();
    expect(tx.telegramAdvertiserTagAssignment.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes a workspace tag and remembers removal of a built-in audience tag', async () => {
    const remove = jest.fn().mockResolvedValue({ audienceKey: 'внеш' });
    const upsert = jest.fn();
    const tx = {
      telegramAdvertiserTag: { findFirst: jest.fn().mockResolvedValue(null), delete: remove },
      telegramAdCrmWorkspaceSettings: { upsert },
      $executeRaw: jest.fn(),
    };
    const service = new TelegramCrmTagCommandService(
      {
        $transaction: async (run: (value: typeof tx) => unknown) => run(tx),
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
    );
    await service.deleteTag('user-1', 'tag-1');
    expect(remove).toHaveBeenCalledWith({
      where: { id: 'tag-1', workspaceId: 'workspace-1', systemKey: null },
      select: { audienceKey: true },
    });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace-1' },
        update: { disabledAudienceTagKeys: { push: 'внеш' } },
      }),
    );
    expect(tx.$executeRaw).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.stringContaining('array_remove("importTagIds"'),
      ]),
      'tag-1',
      'workspace-1',
      'tag-1',
    );
  });

  it('accepts a repeated deletion without changing import settings or invalidating the cache', async () => {
    const tx = {
      telegramAdvertiserTag: {
        findFirst: jest.fn().mockResolvedValue(null),
        delete: jest.fn().mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('Tag missing', {
            code: 'P2025',
            clientVersion: 'test',
          }),
        ),
      },
      telegramAdCrmWorkspaceSettings: { upsert: jest.fn() },
      $executeRaw: jest.fn(),
    };
    const cache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmTagCommandService(
      {
        $transaction: async (run: (value: typeof tx) => unknown) => run(tx),
      } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      cache as never,
    );

    await expect(service.deleteTag('user-1', 'tag-1')).resolves.toBeUndefined();
    expect(tx.telegramAdCrmWorkspaceSettings.upsert).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(cache.clearWorkspacePath).not.toHaveBeenCalled();
  });

  describe('updateTag', () => {
    it('does not turn an assigned ordinary tag into an audience tag by renaming it', async () => {
      const tx = {
        $executeRaw: jest.fn(),
        telegramAdvertiserTag: {
          findFirst: jest.fn().mockResolvedValue({
            name: 'Other',
            audienceKey: null,
            systemKey: null,
          }),
          update: jest.fn(),
        },
        telegramAdvertiserTagAssignment: {
          findFirst: jest.fn().mockResolvedValue({ tagId: 'tag-1' }),
        },
        telegramCrmConversationTagAssignment: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };
      const service = new TelegramCrmTagCommandService(
        {
          $transaction: (work: (db: typeof tx) => unknown) => work(tx),
        } as never,
        {
          require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
          context: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
          can: jest.fn().mockResolvedValue(true),
        } as never,
      );
      await expect(
        service.updateTag('user', 'tag-1', { name: 'Внеш' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.telegramAdvertiserTag.update).not.toHaveBeenCalled();
    });
    const update = jest.fn();
    const authorization = {
      require: jest.fn(),
      context: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      can: jest.fn().mockResolvedValue(true),
    };
    const cache = { clearWorkspacePath: jest.fn() };
    const service = new TelegramCrmTagCommandService(
      { telegramAdvertiserTag: { update } } as never,
      authorization as never,
      cache as never,
    );

    beforeEach(() => {
      update.mockReset();
      authorization.require.mockReset();
      cache.clearWorkspacePath.mockClear();
    });

    it('updates the existing workspace tag without changing its audience key', async () => {
      update.mockResolvedValue({
        id: 'tag-1',
        name: 'Partner agencies',
        color: '#38bdf8',
        systemKey: null,
        audienceKey: 'внеш',
        emoji: '⭐',
      });
      await expect(
        service.updateTag('user-1', 'tag-1', {
          name: ' Partner agencies ',
          color: '#38bdf8',
          emoji: '⭐',
        }),
      ).resolves.toMatchObject({
        id: 'tag-1',
        name: 'Partner agencies',
        assignmentMode: 'MANUAL',
        emojiPresentation: { type: 'unicode', value: '⭐' },
      });
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tag-1', workspaceId: 'workspace-1', systemKey: null },
          data: { name: 'Partner agencies', color: '#38bdf8', emoji: '⭐' },
        }),
      );
      expect(cache.clearWorkspacePath).toHaveBeenCalledWith(
        'workspace-1',
        '/telegram-crm/contacts',
      );
    });

    it.each([
      ['P2025', NotFoundException],
      ['P2002', ConflictException],
    ] as const)(
      'reports %s without changing the contact cache',
      async (code, exception) => {
        update.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError(code, {
            code,
            clientVersion: 'test',
          }),
        );
        await expect(
          service.updateTag('user-1', 'tag-1', { name: 'Valid name' }),
        ).rejects.toBeInstanceOf(exception);
        expect(cache.clearWorkspacePath).not.toHaveBeenCalled();
      },
    );

    it('requires permission to edit workspace-wide tags', async () => {
      authorization.require.mockRejectedValueOnce(new ForbiddenException());
      await expect(
        service.updateTag('user-1', 'tag-1', { name: 'Valid name' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(authorization.require).toHaveBeenCalledWith(
        'user-1',
        'adSales.crm.editAny',
      );
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('replaces manual tags while preserving automatically managed purchase tags', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValue([{ id: 'workflow-tag' }]),
      },
      telegramAdvertiserTagAssignment: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
      },
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValueOnce([
          {
            id: 'workflow-tag',
            name: 'Mutual promotion',
            color: '#a78bfa',
            systemKey: 'WORKFLOW:MUTUAL_PROMOTION',
          },
        ]),
      },
      $transaction: jest.fn(async (work: (value: unknown) => unknown) =>
        work(tx),
      ),
    };
    const service = new TelegramCrmTagCommandService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
    );

    const result = await service.setTags('user-1', 'contact-1', {
      tagIds: ['workflow-tag'],
    });

    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.telegramAdvertiserTag.findMany.mock.invocationCallOrder[0],
    );
    expect(tx.telegramAdvertiserTagAssignment.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          advertiserId: 'contact-1',
          tag: expect.any(Object),
        }),
      }),
    );
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'workflow-tag',
          assignmentMode: 'MANUAL',
        }),
      ]),
    );
  });

  it('rejects a tag from another workspace or an automatic tag', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdvertiserTagAssignment: {
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'contact-1',
          workspaceId: 'workspace-1',
          ownerMemberId: 'member-1',
          archivedAt: null,
        }),
      },
      $transaction: (run: (db: typeof tx) => unknown) => run(tx),
    };
    const service = new TelegramCrmTagCommandService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        context: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
        }),
        can: jest.fn().mockResolvedValue(true),
        requireOwnOrAny: jest.fn(),
      } as never,
    );

    await expect(
      service.setTags('user-1', 'contact-1', {
        tagIds: ['automatic-or-foreign-tag'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      tx.telegramAdvertiserTagAssignment.deleteMany,
    ).not.toHaveBeenCalled();
    expect(
      tx.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
  });
});
