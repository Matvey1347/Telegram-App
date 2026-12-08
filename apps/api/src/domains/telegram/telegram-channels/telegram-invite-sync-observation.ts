import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import type {
  TelegramInviteSyncService,
  InviteSyncExecution,
} from './telegram-invite-sync.service';
import {
  ChannelReadObservation,
  StaleChannelReadObservation,
} from './telegram-channel-read-observation';
import { readPublicInfoObservationIdentity } from './telegram-public-info-observation';

export async function syncInviteLinksForWorkspace(
  service: Pick<TelegramInviteSyncService, 'syncChannelInviteLinks'>,
  prisma: PrismaService,
  access: TelegramChannelAccessService,
  workspaceId: string,
  channelId: string,
  accountId: string,
  execution: InviteSyncExecution,
) {
  const channel = await readPublicInfoObservationIdentity(
    prisma,
    workspaceId,
    channelId,
  );
  if (!channel) throw new StaleChannelReadObservation();
  const account = await access.connectedAccount(
    workspaceId,
    channelId,
    accountId,
  );
  const createdFrom =
    execution.createdFrom !== undefined
      ? execution.createdFrom
      : (
          await prisma.telegramChannel.findFirst({
            where: { id: channelId, workspaceId },
            select: { inviteLinksSyncFrom: true },
          })
        )?.inviteLinksSyncFrom;
  const observation = await ChannelReadObservation.begin(
    prisma,
    channel,
    account,
    {
      signal: execution.signal,
      expectedChatId: execution.expectedChatId,
      beforeRemote: execution.beforeRemote,
      assertLive: execution.assertLive,
    },
    'invite-links',
  );
  try {
    return await service.syncChannelInviteLinks({
      workspaceId,
      channelId,
      account,
      channelReference: access.mtprotoChannelReference(channel),
      channelObservation: channel,
      observation,
      execution,
      createdFrom,
    });
  } catch (error) {
    observation.rethrowRateLimit(error);
    throw error;
  }
}
