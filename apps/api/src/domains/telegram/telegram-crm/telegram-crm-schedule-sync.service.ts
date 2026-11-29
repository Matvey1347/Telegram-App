import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { CrmScheduleSyncPage } from '@telegram-system/shared';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramCrmEventHub } from './telegram-crm-event-hub.service';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';

const PAGE_SIZE = 12;

@Injectable()
export class TelegramCrmScheduleSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly runtime: TelegramCrmRuntimeManager,
    private readonly messages: TelegramCrmMessageBatchWriter,
    private readonly events: TelegramCrmEventHub,
  ) {}

  async sync(userId: string, accountId: string, cursor?: string): Promise<CrmScheduleSyncPage> {
    if (cursor && !/^[a-z0-9_-]{1,100}$/i.test(cursor)) {
      throw new BadRequestException('Invalid Telegram schedule cursor');
    }
    const { workspaceId } = await this.authorization.require(userId, 'adSales.crm.editAny');
    return this.runtime.withAccountHandle(workspaceId, accountId, 'sync', async (handle) => {
      if (!handle.getScheduledMessageIds) throw new Error('Telegram scheduled history is unavailable');
      const rows = await this.prisma.telegramCrmConversation.findMany({
        where: { workspaceId, mtprotoAccountId: accountId,
          ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE + 1,
        select: { id: true, contactId: true, telegramAccessHash: true, scheduledTelegramMessageIds: true,
          scheduledTelegramRevision: true, peer: { select: { telegramUserId: true, username: true } },
          contact: { select: { ownerMemberId: true } } },
      });
      const page = rows.slice(0, PAGE_SIZE);
      const changed = new Map<string, string | null>();
      let failed = 0;
      let scheduledDialogs = 0;
      let updatedDialogs = 0;
      let unlinkedChanged = false;
      const notify = () => {
        if (changed.size) this.messages.invalidateContactReadCache(workspaceId);
        if (unlinkedChanged) this.events.emit({ type: 'folders.updated', workspaceId, ownerMemberId: null, occurredAt: new Date().toISOString() });
        for (const [contactId, ownerMemberId] of changed) {
          this.events.emit({ type: 'contact.updated', workspaceId, contactId, ownerMemberId,
            occurredAt: new Date().toISOString(), salesScheduleChanged: true });
        }
      };
      try {
        for (const row of page) {
          try {
            const peer = row.telegramAccessHash
              ? { telegramUserId: row.peer.telegramUserId, telegramAccessHash: row.telegramAccessHash }
              : await handle.resolvePrivatePeer(row.peer);
            const ids = [...new Set(await handle.getScheduledMessageIds(peer))];
            if (ids.length) scheduledDialogs += 1;
            if (ids.length === row.scheduledTelegramMessageIds.length &&
                ids.every((id) => row.scheduledTelegramMessageIds.includes(id))) continue;
            const result = await this.prisma.telegramCrmConversation.updateMany({
              where: { workspaceId, mtprotoAccountId: accountId, id: row.id, scheduledTelegramRevision: row.scheduledTelegramRevision },
              data: { scheduledTelegramMessageIds: ids, scheduledTelegramRevision: { increment: 1 } },
            });
            if (!result.count) continue;
            updatedDialogs += 1;
            if (row.contactId) changed.set(row.contactId, row.contact?.ownerMemberId ?? null);
            else unlinkedChanged = true;
          } catch (error) {
            const retryAfterSeconds = getTelegramFloodWaitSeconds(error);
            if (retryAfterSeconds) {
              throw new HttpException({ message: 'CRM_SCHEDULE_SYNC_RATE_LIMITED', retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
            }
            failed += 1;
          }
        }
      } finally {
        notify();
      }
      return { nextCursor: rows.length > PAGE_SIZE ? page.at(-1)!.id : null, checked: page.length, failed, scheduledDialogs, updatedDialogs };
    });
  }
}
