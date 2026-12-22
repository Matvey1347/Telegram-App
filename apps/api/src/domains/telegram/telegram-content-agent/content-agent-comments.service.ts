import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramMtprotoClient } from '../../../telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { type AgentPost, DAY } from './content-agent-metrics';

const POSTS = 12;
const PER_POST = 60;
const MAX_CHARACTERS = 24_000;
/** The reader shares a Telegram session with other work, so it keeps away from publications. */
const QUIET_MS = 2 * 60_000;

export type ReadComments = {
  /** null: comments exist but could not be read this time. */
  posts: { post: AgentPost; texts: string[] }[] | null;
  count: number;
};

@Injectable()
export class ContentAgentCommentsService {
  private readonly logger = new Logger(ContentAgentCommentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly telegram: TelegramMtprotoClient,
  ) {}

  async read(
    workspaceId: string,
    channelId: string,
    posts: AgentPost[],
    now: Date,
  ): Promise<ReadComments> {
    const commented = posts
      .filter(
        ({ commentsNow, postDate }) =>
          commentsNow > 0 && now.getTime() - postDate.getTime() < 30 * DAY,
      )
      .sort((a, b) => b.commentsNow - a.commentsNow)
      .slice(0, POSTS);
    if (!commented.length) return { posts: [], count: 0 };
    try {
      await this.waitForQuietTime(workspaceId);
      const channel = await this.prisma.telegramChannel.findFirstOrThrow({
        where: { id: channelId, workspaceId },
      });
      const account = await this.access.connectedAccount(
        workspaceId,
        channelId,
      );
      const read = await this.telegram.readPostComments({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(channel),
        messageIds: commented.map(({ messageId }) => messageId),
        perPost: PER_POST,
      });
      let left = MAX_CHARACTERS;
      const result = read.flatMap(({ messageId, texts }) => {
        const post = commented.find((item) => item.messageId === messageId);
        const kept = texts
          .map((text) => text.slice(0, 400))
          .filter((text) => (left -= text.length) > 0);
        return post && kept.length ? [{ post, texts: kept }] : [];
      });
      return {
        posts: result,
        count: result.reduce((sum, { texts }) => sum + texts.length, 0),
      };
    } catch (error) {
      // Metrics alone are still useful; the report says that comments were not read.
      this.logger.warn(
        `Comments of channel ${channelId} were not read: ${error instanceof Error ? error.name : 'Error'}`,
      );
      return { posts: null, count: 0 };
    }
  }

  private async waitForQuietTime(workspaceId: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const near = await this.prisma.telegramManagedPost.findFirst({
        where: {
          workspaceId,
          status: { in: ['SCHEDULED', 'PUBLISHING'] },
          scheduledAt: {
            gte: new Date(Date.now() - QUIET_MS),
            lte: new Date(Date.now() + QUIET_MS),
          },
        },
        orderBy: { scheduledAt: 'desc' },
        select: { scheduledAt: true },
      });
      if (!near?.scheduledAt) return;
      const wait = near.scheduledAt.getTime() + QUIET_MS - Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
    }
    throw new Error('CONTENT_AGENT_NO_QUIET_TIME');
  }
}
