import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CLIENT_CHANNEL_TAKEN,
  type TelegramPlacementChannelOption,
} from '@telegram-system/shared';
import { listPlacementChannels } from '@api/telegram/shared/imports/telegram-placement-channels';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';

/**
 * A client's private channel cannot be told by its link, so a person points at
 * it among the channels we administer. Only those who manage the accounts see
 * the list, and one's own accounts only without the right to all of them.
 */
@Injectable()
export class TelegramAdvertiserChannelChoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly channels: TelegramAdvertiserChannelsService,
  ) {}

  async options(userId: string): Promise<TelegramPlacementChannelOption[]> {
    return (await this.visible(userId)).map((row) => ({
      id: row.id,
      title: row.title,
      username: row.username,
      canManageInviteLinks: row.accesses.some(
        (access) => access.canManageInviteLinks,
      ),
    }));
  }

  /** `null` takes a wrong choice back. */
  async choose(
    userId: string,
    advertiserId: string,
    id: string,
    placementChannelId: string | null,
  ) {
    const visible = await this.visible(userId);
    const chosen = visible.find((row) => row.id === placementChannelId);
    if (placementChannelId !== null && !chosen)
      throw new NotFoundException('Placement channel not found');
    try {
      return await this.channels.setChat(
        userId,
        advertiserId,
        id,
        chosen?.telegramChatId ?? null,
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(CLIENT_CHANNEL_TAKEN);
      throw error;
    }
  }

  private async visible(userId: string) {
    const { workspaceId } = await this.authorization.context(userId);
    const { assignedMemberId } = await this.authorization.scope(
      userId,
      'mtproto.manageOwn',
      'mtproto.manageAny',
    );
    const rows = await listPlacementChannels(this.prisma, workspaceId);
    if (!assignedMemberId) return rows;
    const accounts = await this.prisma.telegramUserAccountIntegration.findMany({
      where: { workspaceId, assignedMemberId },
      select: { id: true },
    });
    const own = new Set(accounts.map((account) => account.id));
    return rows.filter((row) =>
      row.accesses.some(
        (access) => access.sourceType === 'MTPROTO' && own.has(access.sourceId),
      ),
    );
  }
}
