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
import {
  workingAccount,
  workingSources,
} from './telegram-advertiser-channel-access';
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
    const { workspaceId, rows } = await this.visible(userId);
    const working = await workingSources(
      this.prisma,
      workspaceId,
      rows.flatMap((row) => row.accesses),
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      username: row.username,
      canManageInviteLinks: row.accesses.some(
        (access) => access.canManageInviteLinks && working.has(access.sourceId),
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
    const { rows } = await this.visible(userId);
    const chosen = rows.find((row) => row.id === placementChannelId);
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

  /** With the right to one's own accounts only, the others' rights are left out. */
  private async visible(userId: string) {
    const { workspaceId } = await this.authorization.context(userId);
    const { assignedMemberId } = await this.authorization.scope(
      userId,
      'mtproto.manageOwn',
      'mtproto.manageAny',
    );
    const rows = await listPlacementChannels(this.prisma, workspaceId);
    if (!assignedMemberId) return { workspaceId, rows };
    const accounts = await this.prisma.telegramUserAccountIntegration.findMany({
      where: { workspaceId, assignedMemberId, ...workingAccount },
      select: { id: true },
    });
    const own = new Set(accounts.map((account) => account.id));
    return {
      workspaceId,
      rows: rows
        .map((row) => ({
          ...row,
          accesses: row.accesses.filter(
            (access) =>
              access.sourceType === 'MTPROTO' && own.has(access.sourceId),
          ),
        }))
        .filter((row) => row.accesses.length),
    };
  }
}
