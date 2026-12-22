import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';

@Injectable()
export class TelegramChannelPublishersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly support: TelegramChannelsSupportService,
  ) {}

  /// Replaces the channel's bot publisher list: position 1 is the primary bot,
  /// the next ones are reserves, bots left out lose their position.
  async setOrder(userId: string, channelId: string, botSourceIds: string[]) {
    const workspaceId = await this.support.workspace(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');

    const bots = { workspaceId, channelId, sourceType: TelegramSourceType.BOT };
    await this.prisma.$transaction(async (tx) => {
      // Cleared first: (channelId, publishingOrder) is unique.
      await tx.telegramChannelSourceAccess.updateMany({
        where: { ...bots, publishingOrder: { not: null } },
        data: { publishingOrder: null },
      });
      for (const [index, sourceId] of botSourceIds.entries()) {
        const { count } = await tx.telegramChannelSourceAccess.updateMany({
          where: { ...bots, sourceId },
          data: { publishingOrder: index + 1 },
        });
        // Throwing rolls the whole replacement back.
        if (!count) {
          throw new BadRequestException(
            'Only bots connected to this channel can be publishers',
          );
        }
      }
    });
    return this.sourceAccess.sourcesForChannel(workspaceId, channelId);
  }
}
