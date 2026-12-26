import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { TelegramChannelSourceRole, TelegramSourceType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramBotInviteCountersService } from '../telegram-channels/telegram-bot-invite-counters.service';
import { ownBotInviteEvent } from './telegram-system-bot-invite-filter';
import { systemBotAccessGeneration } from '@api/telegram/shared/invites/telegram-system-bot-access-generation';

type Update = Parameters<typeof ownBotInviteEvent>[0];
type Channel = { id: string; workspaceId: string };
type CacheEntry = { expiresAt: number; value: Promise<Channel[]> };

@Injectable()
export class TelegramSystemBotInviteEventsService {
  private readonly channels = new Map<string, CacheEntry>();
  private readonly queue: Array<() => void> = [];
  private running = 0;
  private generation = systemBotAccessGeneration();
  private invalidations = 0;
  constructor(private readonly prisma: PrismaService, private readonly counters: TelegramBotInviteCountersService) {}

  invalidate() { this.invalidations += 1; this.channels.clear(); }

  private connected(chatId: string) {
    if (this.generation !== systemBotAccessGeneration()) { this.channels.clear(); this.generation = systemBotAccessGeneration(); }
    const now = Date.now(), existing = this.channels.get(chatId);
    if (existing && existing.expiresAt > now) return existing.value;
    if (this.channels.size >= 10_000) this.channels.delete(this.channels.keys().next().value!);
    const entry: CacheEntry = { expiresAt: now + 2_000, value: Promise.resolve([]) };
    entry.value = this.prisma.telegramChannel.findMany({
      where: { isActive: true, telegramChatId: { in: [chatId, `-100${chatId}`] }, sourceAccesses: { some: {
        sourceId: 'system-bot-production', sourceType: TelegramSourceType.BOT,
        role: { in: [TelegramChannelSourceRole.OWNER, TelegramChannelSourceRole.ADMIN] },
      } } }, select: { id: true, workspaceId: true },
    }).then((channels) => {
      if (this.channels.get(chatId) === entry) entry.expiresAt = Date.now() + (channels.length ? 30_000 : 2_000);
      return channels;
    }).catch((error) => { if (this.channels.get(chatId) === entry) this.channels.delete(chatId); throw error; });
    this.channels.set(chatId, entry);
    return entry.value;
  }

  private schedule<T>(work: () => Promise<T>): Promise<T> {
    if (this.queue.length >= 500) return Promise.reject(new ServiceUnavailableException('Invite event queue is full'));
    return new Promise<T>((resolve, reject) => {
      this.queue.push(() => {
        this.running += 1;
        void work().then(resolve, reject).finally(() => { this.running -= 1; this.pump(); });
      });
      this.pump();
    });
  }

  private pump() {
    while (this.running < 2 && this.queue.length) this.queue.shift()!();
  }

  async handle(update: Update, botId: string) {
    const event = ownBotInviteEvent(update, botId);
    if (!event) return false;
    return this.schedule(async () => {
      const revision = this.invalidations, accessGeneration = systemBotAccessGeneration();
      const connected = await this.connected(event.chatId);
      if (revision !== this.invalidations || accessGeneration !== systemBotAccessGeneration())
        throw new ServiceUnavailableException('Channel access changed while processing invite event');
      if (!connected.length) return false;
      return this.counters.record({ ...event, botId }, connected);
    });
  }
}
