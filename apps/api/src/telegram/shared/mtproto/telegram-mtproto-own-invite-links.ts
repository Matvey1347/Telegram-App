import { Api, TelegramClient } from 'telegram';
import { normalizeTelegramUsername } from '@api/telegram/shared/imports/telegram-import.helpers';
import { livePending } from './telegram-pending-join-requests';
import { getTelegramFloodWaitSeconds } from './telegram-session-errors';
import {
  InviteReadPass,
  inviteReadStop,
  inviteReadStopWarning,
} from './telegram-invite-read-stop';
import type { TelegramInviteLinksResult } from './telegram-invite-links.types';
import type {
  ImportableTelegramEntity,
  InviteLinkLoadedCallback,
  InviteLinksProgressCallback,
} from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

type Dependencies = {
  collectInviteLinksForAdmin: TelegramMtprotoClient['collectInviteLinksForAdmin'];
  getInviteAdminPhotoUrl: TelegramMtprotoClient['getInviteAdminPhotoUrl'];
  getTelegramErrorCode: TelegramMtprotoClient['getTelegramErrorCode'];
  telegramMetadataTimeoutMs: TelegramMtprotoClient['telegramMetadataTimeoutMs'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
};

/**
 * Telegram lists the invite-link creators only to the channel owner. Any other
 * administrator with invite rights can still read the links they created, so
 * the result is always partial. When Telegram refuses both lists, that refusal
 * is the result.
 */
export async function readOwnInviteLinks(
  context: Dependencies,
  params: {
    client: TelegramClient;
    entity: ImportableTelegramEntity;
    selfUser: Api.User;
    knownUsers: Map<string, Api.User>;
    createdFrom?: Date | null;
    onProgress?: InviteLinksProgressCallback;
    onInviteLinkLoaded?: InviteLinkLoadedCallback;
    readPass?: InviteReadPass;
  },
): Promise<TelegramInviteLinksResult> {
  const { client, entity, selfUser } = params;
  const warnings: string[] = [];
  const readPass = params.readPass ?? new InviteReadPass();
  let loadedCount = 0;
  const branches = await Promise.allSettled(
    [false, true].map((revoked) =>
      context.collectInviteLinksForAdmin({
        client,
        peer: entity,
        adminId: new Api.InputUserSelf(),
        adminUser: selfUser,
        knownUsers: params.knownUsers,
        revoked,
        createdFrom: params.createdFrom,
        warnings,
        readPass,
        onInviteLinkLoaded: async (link) => {
          loadedCount += 1;
          await params.onProgress?.({
            phase: 'loading_invite_links',
            message: `Loading own invite links ${loadedCount}`,
            stageCurrent: loadedCount,
            stageTotal: loadedCount,
          });
          await params.onInviteLinkLoaded?.(
            link,
            loadedCount,
            loadedCount,
            warnings,
          );
        },
      }),
    ),
  );
  const failures = branches.flatMap((branch) =>
    branch.status === 'rejected' ? [branch.reason as unknown] : [],
  );
  if (failures.length === branches.length) {
    // A rate limit wins: callers defer the account instead of failing it.
    throw failures.find(getTelegramFloodWaitSeconds) ?? failures[0];
  }
  for (const failure of failures) {
    const seconds = getTelegramFloodWaitSeconds(failure);
    warnings.push(
      seconds
        ? `FLOOD_WAIT_${seconds}: some own invite links could not be read.`
        : /timed out/i.test(String(failure))
          ? 'INVITE_READ_TIMEOUT: some own invite links could not be read.'
          : `Some own invite links could not be read: ${context.getTelegramErrorCode(failure).match(/^[A-Z][A-Z0-9_]{1,79}$/u)?.[0] ?? 'UNAVAILABLE'}`,
    );
  }
  const links = branches.flatMap((branch) =>
    branch.status === 'fulfilled' ? branch.value.links : [],
  );
  const stopped =
    failures.some((failure) => inviteReadStop(failure)) ||
    warnings.some((warning) => inviteReadStop(warning));
  const pendingJoinRequestsCount = stopped
    ? null
    : await livePending(client, entity, null, (request) =>
        context
          .withTimeout(
            request,
            context.telegramMetadataTimeoutMs,
            'Telegram pending join requests lookup',
          )
          .catch((error: unknown) => {
            // The count stays unverified, but the wait must reach callers.
            const seconds = getTelegramFloodWaitSeconds(error);
            if (seconds) {
              warnings.push(
                `FLOOD_WAIT_${seconds}: pending join requests could not be read.`,
              );
            } else if (/timed out/i.test(String(error))) {
              warnings.push(
                'INVITE_READ_TIMEOUT: pending join requests could not be read.',
              );
            }
            throw error;
          }),
      );
  const stoppedAfterPending =
    stopped || warnings.some((warning) => inviteReadStop(warning));
  let photoUrl: string | null = null;
  if (!stoppedAfterPending) {
    try {
      photoUrl = await context.getInviteAdminPhotoUrl(client, selfUser, readPass);
    } catch (error) {
      const photoStop = readPass.record(error);
      if (!photoStop) throw error;
      warnings.push(inviteReadStopWarning(photoStop));
    }
  }
  return {
    pendingJoinRequestsCount,
    scope: 'PARTIAL_ADMINS',
    expectedTotalLinks: null,
    admins: [
      {
        telegramUserId: String(selfUser.id),
        username: normalizeTelegramUsername(selfUser.username),
        firstName: selfUser.firstName || null,
        lastName: selfUser.lastName || null,
        photoUrl,
        activeLinksCount: links.filter((link) => !link.revoked).length,
        revokedLinksCount: links.filter((link) => link.revoked).length,
      },
    ],
    links,
    warnings,
  };
}
