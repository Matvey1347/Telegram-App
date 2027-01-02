import { BadRequestException, Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramCrmMessageDirection,
  TelegramCrmMessageOrigin,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { StoreCrmMessageInput } from './telegram-crm.dto';
import { crmMessageSelect, mapCrmMessage } from './telegram-crm-message.mapper';
import { isPrismaUniqueConflict } from './telegram-crm-prisma-errors';
import { mayContainAudienceOffer, wakeAudienceMessages } from './telegram-crm-audience-message-wake';

@Injectable()
export class TelegramCrmMessageStoreService {
  constructor(private readonly prisma: PrismaService) {}

  async store(input: StoreCrmMessageInput) {
    this.validateOrigin(input);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const conversation = await tx.telegramCrmConversation.findFirst({
          where: {
            id: input.conversationId,
            workspaceId: input.workspaceId,
            mtprotoAccountId: input.mtprotoAccountId,
          },
          select: {
            id: true,
            contactId: true,
            lastMessageAt: true,
            lastInboundAt: true,
            lastOutboundAt: true,
            unreadCount: true,
          },
        });
        if (!conversation) {
          throw new BadRequestException(
            'Message Conversation and account do not match',
          );
        }
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "TelegramCrmConversation" WHERE id=${input.conversationId} AND "workspaceId"=${input.workspaceId} AND "mtprotoAccountId"=${input.mtprotoAccountId} FOR UPDATE`,
        );
        const deleted =
          input.telegramMessageId && /^\d+$/.test(input.telegramMessageId)
            ? await tx.telegramCrmDeletedMessage.findUnique({
                where: {
                  mtprotoAccountId_telegramMessageId: {
                    mtprotoAccountId: input.mtprotoAccountId,
                    telegramMessageId: Number(input.telegramMessageId),
                  },
                },
              })
            : null;
        if (deleted) throw new BadRequestException('CHAT_MESSAGE_DELETED');
        await this.requireMember(tx, input.workspaceId, input.sentByMemberId);
        const sentAt = new Date(input.sentAt);
        const created = await tx.telegramCrmMessage.create({
          data: {
            workspaceId: input.workspaceId,
            conversationId: input.conversationId,
            telegramMessageId: input.telegramMessageId,
            mtprotoAccountId: input.mtprotoAccountId,
            direction: input.direction,
            audiencePending: input.direction === 'OUTBOUND' && mayContainAudienceOffer(input.text),
            origin: input.origin,
            sentByMemberId: input.sentByMemberId ?? null,
            text: input.text ?? null,
            contentMetadata:
              (input.contentMetadata as Prisma.InputJsonValue | undefined) ??
              Prisma.JsonNull,
            sentAt,
            editedAt: input.editedAt ? new Date(input.editedAt) : null,
          },
          select: crmMessageSelect,
        });
        const update = this.conversationUpdate(conversation, input, sentAt);
        if (Object.keys(update).length) {
          await tx.telegramCrmConversation.update({
            where: { id: conversation.id },
            data: update,
          });
        }
        return created;
      });
      if (input.direction === 'OUTBOUND' && mayContainAudienceOffer(input.text)) wakeAudienceMessages();
      return mapCrmMessage(row);
    } catch (error) {
      if (!isPrismaUniqueConflict(error)) throw error;
      const existing = await this.prisma.telegramCrmMessage.findUnique({
        where: {
          conversationId_telegramMessageId: {
            conversationId: input.conversationId,
            telegramMessageId: input.telegramMessageId,
          },
        },
        select: crmMessageSelect,
      });
      if (!existing || existing.workspaceId !== input.workspaceId) throw error;
      return mapCrmMessage(existing);
    }
  }

  private validateOrigin(input: StoreCrmMessageInput) {
    if (
      input.origin === TelegramCrmMessageOrigin.TELEGRAM_SYNC &&
      input.sentByMemberId
    ) {
      throw new BadRequestException(
        'Historical Telegram messages cannot be attributed to a Member',
      );
    }
    if (
      input.origin === TelegramCrmMessageOrigin.MANUAL &&
      !input.sentByMemberId
    ) {
      throw new BadRequestException('Manual messages require a sending Member');
    }
  }

  private async requireMember(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    memberId: string | null | undefined,
  ) {
    if (!memberId) return;
    const member = await tx.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
      select: { id: true },
    });
    if (!member)
      throw new BadRequestException('Sending Member is not in workspace');
  }

  private conversationUpdate(
    conversation: {
      lastMessageAt: Date | null;
      lastInboundAt: Date | null;
      lastOutboundAt: Date | null;
      unreadCount: number;
    },
    input: StoreCrmMessageInput,
    sentAt: Date,
  ): Prisma.TelegramCrmConversationUpdateInput {
    const update: Prisma.TelegramCrmConversationUpdateInput = {};
    if (input.direction === TelegramCrmMessageDirection.INBOUND) {
      update.inboundMessageCount = { increment: 1 };
    } else {
      update.outboundMessageCount = { increment: 1 };
    }
    if (!conversation.lastMessageAt || sentAt > conversation.lastMessageAt) {
      update.lastMessageAt = sentAt;
    }
    if (
      input.direction === TelegramCrmMessageDirection.INBOUND &&
      (!conversation.lastInboundAt || sentAt > conversation.lastInboundAt)
    ) {
      update.lastInboundAt = sentAt;
      update.unreadCount = {
        increment: input.unreadDelta ?? 1,
      };
    }
    if (
      input.direction === TelegramCrmMessageDirection.OUTBOUND &&
      (!conversation.lastOutboundAt || sentAt > conversation.lastOutboundAt)
    ) {
      update.lastOutboundAt = sentAt;
    }
    return update;
  }
}
