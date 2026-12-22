import { TelegramChannelSourceRole } from '@prisma/client';

export function normalizeMtprotoPermissions(
  raw: Record<string, unknown> | null | undefined,
) {
  const adminRights = raw?.adminRights as
    | Record<string, unknown>
    | null
    | undefined;
  const role = raw?.isCreator
    ? TelegramChannelSourceRole.OWNER
    : adminRights
      ? TelegramChannelSourceRole.ADMIN
      : TelegramChannelSourceRole.UNKNOWN;
  return {
    role,
    permissions: {
      canPostMessages: Boolean(raw?.isCreator || adminRights?.postMessages),
      canEditMessages: Boolean(raw?.isCreator || adminRights?.editMessages),
      canDeleteMessages: Boolean(raw?.isCreator || adminRights?.deleteMessages),
      canInviteUsers: Boolean(raw?.isCreator || adminRights?.inviteUsers),
      canManageInviteLinks: Boolean(raw?.isCreator || adminRights?.inviteUsers),
      canViewStats:
        typeof raw?.canViewStats === 'boolean'
          ? raw.canViewStats
          : Boolean(raw?.isCreator || adminRights),
    },
  };
}

export function normalizeBotPermissions(
  raw: Record<string, unknown> | null | undefined,
) {
  const status =
    typeof raw?.status === 'string' ? raw.status.toLowerCase() : '';
  const role =
    status === 'creator'
      ? TelegramChannelSourceRole.OWNER
      : status === 'administrator'
        ? TelegramChannelSourceRole.ADMIN
        : status === 'member'
          ? TelegramChannelSourceRole.MEMBER
          : TelegramChannelSourceRole.UNKNOWN;
  return {
    role,
    permissions: {
      canPostMessages: Boolean(raw?.can_post_messages || status === 'creator'),
      canEditMessages: Boolean(raw?.can_edit_messages || status === 'creator'),
      canDeleteMessages: Boolean(
        raw?.can_delete_messages || status === 'creator',
      ),
      canInviteUsers: Boolean(raw?.can_invite_users || status === 'creator'),
      canManageInviteLinks: Boolean(
        raw?.can_invite_users || status === 'creator',
      ),
      canViewStats: false,
    },
  };
}
