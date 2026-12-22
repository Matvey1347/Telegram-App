import { TelegramChannelSourceRole, TelegramSourceType } from '@prisma/client';
import { TelegramSourceAccessService } from './telegram-source-access.service';

const none = {
  canPostMessages: false,
  canEditMessages: false,
  canDeleteMessages: false,
  canInviteUsers: false,
  canManageInviteLinks: false,
  canViewStats: false,
};
const all = {
  canPostMessages: true,
  canEditMessages: true,
  canDeleteMessages: true,
  canInviteUsers: true,
  canManageInviteLinks: true,
  canViewStats: true,
};

describe('source permission normalization', () => {
  const service = new TelegramSourceAccessService({} as never);

  it.each([
    [null, TelegramChannelSourceRole.UNKNOWN, none],
    [undefined, TelegramChannelSourceRole.UNKNOWN, none],
    [
      { isCreator: true, canViewStats: false },
      TelegramChannelSourceRole.OWNER,
      { ...all, canViewStats: false },
    ],
    [
      { canViewStats: true },
      TelegramChannelSourceRole.UNKNOWN,
      { ...none, canViewStats: true },
    ],
    [
      { adminRights: { editMessages: true } },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canEditMessages: true, canViewStats: true },
    ],
    [
      { adminRights: {} },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canViewStats: true },
    ],
    [
      {
        adminRights: {
          postMessages: true,
          deleteMessages: true,
          inviteUsers: true,
        },
        canViewStats: false,
      },
      TelegramChannelSourceRole.ADMIN,
      {
        ...none,
        canPostMessages: true,
        canDeleteMessages: true,
        canInviteUsers: true,
        canManageInviteLinks: true,
      },
    ],
    [
      { postMessages: true, can_view_stats: true },
      TelegramChannelSourceRole.UNKNOWN,
      none,
    ],
  ])('normalizes MTProto input %#', (raw, role, permissions) => {
    expect(service.normalizeMtprotoPermissions(raw)).toEqual({
      role,
      permissions,
    });
  });

  it.each([
    [null, TelegramChannelSourceRole.UNKNOWN, none],
    [undefined, TelegramChannelSourceRole.UNKNOWN, none],
    [
      { status: 'CREATOR' },
      TelegramChannelSourceRole.OWNER,
      { ...all, canViewStats: false },
    ],
    [
      {
        status: 'Administrator',
        can_post_messages: true,
        can_edit_messages: true,
        can_delete_messages: true,
        can_invite_users: true,
      },
      TelegramChannelSourceRole.ADMIN,
      { ...all, canViewStats: false },
    ],
    [
      { status: 'administrator', can_post_messages: true },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canPostMessages: true },
    ],
    [
      { status: 'administrator', can_edit_messages: true },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canEditMessages: true },
    ],
    [
      { status: 'administrator', can_delete_messages: true },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canDeleteMessages: true },
    ],
    [
      { status: 'administrator', can_invite_users: true },
      TelegramChannelSourceRole.ADMIN,
      { ...none, canInviteUsers: true, canManageInviteLinks: true },
    ],
    [{ status: 'member' }, TelegramChannelSourceRole.MEMBER, none],
    [
      { status: 'left', canPostMessages: true, canViewStats: true },
      TelegramChannelSourceRole.UNKNOWN,
      none,
    ],
  ])('normalizes bot input %#', (raw, role, permissions) => {
    expect(service.normalizeBotPermissions(raw)).toEqual({ role, permissions });
  });

  it('scopes source and integration lookups to each requested workspace', async () => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const scopedService = new TelegramSourceAccessService(prisma as never);
    for (const workspaceId of ['workspace-a', 'workspace-b']) {
      await expect(
        scopedService.sourcesForChannel(workspaceId, 'channel'),
      ).resolves.toEqual([]);
      await expect(
        scopedService.channelsForSource(
          workspaceId,
          'source',
          TelegramSourceType.BOT,
        ),
      ).resolves.toEqual([]);
    }
    for (const [index, workspaceId] of [
      'workspace-a',
      'workspace-b',
    ].entries()) {
      expect(
        prisma.telegramChannelSourceAccess.findMany,
      ).toHaveBeenNthCalledWith(
        index * 2 + 1,
        expect.objectContaining({
          where: { workspaceId, channelId: 'channel' },
        }),
      );
      expect(
        prisma.telegramChannelSourceAccess.findMany,
      ).toHaveBeenNthCalledWith(
        index * 2 + 2,
        expect.objectContaining({
          where: {
            workspaceId,
            sourceId: 'source',
            sourceType: TelegramSourceType.BOT,
          },
        }),
      );
      expect(prisma.telegramBotIntegration.findMany).toHaveBeenNthCalledWith(
        index + 1,
        expect.objectContaining({
          where: expect.objectContaining({ workspaceId }) as unknown,
        }),
      );
      expect(
        prisma.telegramUserAccountIntegration.findMany,
      ).toHaveBeenNthCalledWith(
        index + 1,
        expect.objectContaining({
          where: expect.objectContaining({ workspaceId }) as unknown,
        }),
      );
    }
  });
});
