import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@api/prisma/prisma.service';
import type {
  ConsumerFinanceAssistantChat,
  ConsumerFinanceAssistantChatMode,
  ConsumerFinanceAssistantMessage,
  ConsumerFinanceAssistantMessageInput,
  ConsumerFinanceAssistantMessageResult,
  ConsumerFinanceAssistantPage,
  ConsumerFinanceAssistantTurn,
  ConsumerFinanceAssistantTurnStatus,
} from '@telegram-system/shared';

type Identity = { profileId: string; botIntegrationId: string; telegramBotUserId: string };
const chatSelect = { id: true, title: true, mode: true, updatedAt: true, archivedAt: true } as const;
const turnSelect = { requestId: true, userText: true, assistantText: true, replyTo: true, status: true, result: true, updatedAt: true } as const;
const pageSize = 30;
// This is a presentation deadline only. It never authorizes taking over a
// started paid provider request, and late original completions remain valid.
const unknownAfterMs = 120_000;
type TurnMetadata = Partial<ConsumerFinanceAssistantMessage> & { attachmentFingerprint?: string };

function metadata(value: unknown): TurnMetadata {
  return value && typeof value === 'object' ? value as TurnMetadata : {};
}

function serializeTurn(row: {
  requestId: string; userText: string; assistantText: string | null;
  replyTo: unknown; status: string; result: unknown; updatedAt: Date;
}): ConsumerFinanceAssistantTurn {
  const quote = metadata(row.replyTo);
  const running = row.status === 'PENDING' || row.status === 'CANCEL_REQUESTED';
  const status: ConsumerFinanceAssistantTurnStatus = row.status === 'COMPLETE'
    || row.status === 'QUEUED' || row.status === 'CANCELLED'
    || (running && row.updatedAt.getTime() > Date.now() - unknownAfterMs)
    ? row.status as ConsumerFinanceAssistantTurnStatus
    : 'UNKNOWN';
  return {
    id: row.requestId,
    userText: row.userText,
    assistantText: row.assistantText,
    replyTo: quote.role && typeof quote.text === 'string' ? { role: quote.role, text: quote.text } : null,
    attachment: Boolean(quote.attachmentFingerprint),
    status,
    result: status === 'COMPLETE' ? row.result as ConsumerFinanceAssistantMessageResult | null : null,
  };
}

function profileScope(identity: Identity) {
  return { id: identity.profileId, botIntegrationId: identity.botIntegrationId, telegramBotUserId: identity.telegramBotUserId };
}

function serializeChat(chat: Omit<ConsumerFinanceAssistantChat, 'updatedAt' | 'archivedAt'> & { updatedAt: Date; archivedAt?: Date | null }): ConsumerFinanceAssistantChat {
  return { ...chat, updatedAt: chat.updatedAt.toISOString(), archivedAt: chat.archivedAt?.toISOString() ?? null };
}

function chatTitle(title: string) {
  const trimmed = title.trim();
  if (!trimmed) throw new BadRequestException('Chat title is required');
  return trimmed;
}

@Injectable()
export class FinanceAssistantChatsService {
  // Only the owning process can abort its live provider request. Persisted
  // cancellation intent still prevents admission if another process owns it.
  private readonly active = new Map<string, AbortController>();
  constructor(private readonly prisma: PrismaService) {}

  async list(identity: Identity, cursor?: string, archived = false): Promise<ConsumerFinanceAssistantPage<ConsumerFinanceAssistantChat>> {
    const where = { profile: profileScope(identity), archivedAt: archived ? { not: null } : null };
    if (cursor) {
      const anchor = await this.get(identity, cursor);
      if (Boolean(anchor.archivedAt) !== archived) throw new NotFoundException('Chat not found');
    }
    const rows = await this.prisma.financeAssistantChat.findMany({
      where, select: chatSelect, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: pageSize + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    const items = rows.slice(0, pageSize).map(serializeChat);
    return { items, nextCursor: rows.length > pageSize ? items.at(-1)!.id : null };
  }

  async get(identity: Identity, id: string) {
    const chat = await this.prisma.financeAssistantChat.findFirst({
      where: { id, profile: profileScope(identity) }, select: chatSelect,
    });
    if (!chat) throw new NotFoundException('Chat not found');
    return serializeChat(chat);
  }

  async create(identity: Identity, title: string, mode: ConsumerFinanceAssistantChatMode, chatId?: string) {
    const scope = profileScope(identity);
    const data = { title: chatTitle(title), mode, profile: { connect: scope } };
    if (!chatId) {
      return serializeChat(await this.prisma.financeAssistantChat.create({ data, select: chatSelect }));
    }
    return serializeChat(await this.prisma.financeAssistantChat.upsert({
      where: { id: chatId, profile: scope },
      create: { id: chatId, ...data },
      update: {},
      select: chatSelect,
    }));
  }

  async rename(identity: Identity, id: string, title: string) {
    const updated = await this.prisma.financeAssistantChat.updateMany({
      where: { id, profile: profileScope(identity) }, data: { title: chatTitle(title) },
    });
    if (!updated.count) throw new NotFoundException('Chat not found');
    return this.get(identity, id);
  }

  async move(identity: Identity, id: string, archived: boolean) {
    await this.prisma.financeAssistantChat.updateMany({
      where: { id, profile: profileScope(identity), archivedAt: archived ? null : { not: null } },
      data: { archivedAt: archived ? new Date() : null },
    });
    return this.get(identity, id);
  }

  async remove(identity: Identity, id: string) {
    const deleted = await this.prisma.financeAssistantChat.deleteMany({
      where: { id, profile: profileScope(identity) },
    });
    if (!deleted.count) throw new NotFoundException('Chat not found');
  }

  async turns(identity: Identity, chatId: string, cursor?: string): Promise<ConsumerFinanceAssistantPage<ConsumerFinanceAssistantTurn>> {
    await this.get(identity, chatId);
    const rows = await this.prisma.financeAssistantTurn.findMany({
      where: { chatId },
      select: turnSelect,
      orderBy: [{ createdAt: 'desc' }, { requestId: 'desc' }],
      take: pageSize + 1, ...(cursor && { cursor: { chatId_requestId: { chatId, requestId: cursor } }, skip: 1 }),
    });
    const items = rows.slice(0, pageSize).map(serializeTurn);
    return { items, nextCursor: rows.length > pageSize ? items.at(-1)!.id : null };
  }

  async turn(identity: Identity, chatId: string, turnId: string) {
    const row = await this.prisma.financeAssistantTurn.findFirst({
      where: { chatId, requestId: turnId, chat: { profile: profileScope(identity) } },
      select: turnSelect,
    });
    if (!row) throw new NotFoundException('Turn not found');
    return serializeTurn(row);
  }

  async cancel(identity: Identity, chatId: string, turnId: string) {
    await this.get(identity, chatId);
    const where = { chatId, requestId: turnId, chat: { profile: profileScope(identity) } };
    const queued = await this.prisma.financeAssistantTurn.updateMany({
      where: { ...where, status: 'QUEUED' }, data: { status: 'CANCELLED' },
    });
    if (!queued.count) {
      await this.prisma.financeAssistantTurn.updateMany({
        where: { ...where, status: 'PENDING' }, data: { status: 'CANCEL_REQUESTED' },
      });
      this.active.get(JSON.stringify([chatId, turnId]))?.abort();
    }
    return this.turn(identity, chatId, turnId);
  }

  async run(
    identity: Identity,
    input: ConsumerFinanceAssistantMessageInput,
    respond: (
      history: ConsumerFinanceAssistantMessage[],
      mode: ConsumerFinanceAssistantChatMode,
      signal: AbortSignal,
      checkpoint: (text: string) => void,
    ) => Promise<ConsumerFinanceAssistantMessageResult>,
    options: { signal?: AbortSignal; attachmentFingerprint?: string; partialText?: () => string } = {},
  ) {
    const { chatId, turnId } = input;
    if (!chatId || !turnId) throw new BadRequestException('Chat and turn are required');
    const chat = await this.get(identity, chatId);
    if (options.attachmentFingerprint && chat.mode === 'ADVICE') throw new BadRequestException('Advice chats accept text only');
    options.signal?.throwIfAborted();
    const where = { chatId, requestId: turnId };
    const key = { chatId_requestId: where };
    const payloadMetadata = {
      ...input.replyTo,
      ...(options.attachmentFingerprint && { attachmentFingerprint: options.attachmentFingerprint }),
    };
    try {
      await this.prisma.$transaction(async (transaction) => {
        const inserted = await transaction.financeAssistantTurn.createMany({
          data: { ...where, userText: input.text, status: 'QUEUED',
            ...(Object.keys(payloadMetadata).length > 0 && { replyTo: payloadMetadata }) },
          skipDuplicates: true,
        });
        if (inserted.count) {
          await transaction.financeAssistantChat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });
        }
      });
    } catch (error) {
      // A lost commit response can still leave a valid QUEUED admission.
      // Verify its exact identity below; never infer that a provider ran.
      if (!await this.prisma.financeAssistantTurn.findUnique({ where: key, select: { requestId: true } })) throw error;
    }
    const turn = await this.prisma.financeAssistantTurn.findUniqueOrThrow({ where: key });
    const quote = metadata(turn.replyTo);
    if (turn.userText !== input.text || quote.text !== input.replyTo?.text || quote.role !== input.replyTo?.role
      || quote.attachmentFingerprint !== options.attachmentFingerprint)
      throw new ConflictException('Turn already exists');
    if (turn.status === 'COMPLETE' && turn.result)
      return turn.result as ConsumerFinanceAssistantMessageResult;
    // Only a provably not-yet-started QUEUED row is replayable. A failed,
    // cancelled or stale PENDING row may have incurred provider charges.
    if (turn.status !== 'QUEUED')
      throw new ConflictException('Turn outcome is not safely repeatable');
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const activeKey = JSON.stringify([chatId, turnId]);
    // A second in-process caller cannot replace the actual owner controller.
    if (this.active.has(activeKey)) throw new ConflictException('Turn is already running');
    this.active.set(activeKey, controller);
    const claim = { ...where, attempt: turn.attempt, status: { in: ['PENDING', 'CANCEL_REQUESTED'] } };
    let claimed = false;
    try {
      signal.throwIfAborted();
      claimed = Boolean((await this.prisma.financeAssistantTurn.updateMany({
        where: { ...where, attempt: turn.attempt, status: 'QUEUED' },
        data: { status: 'PENDING' },
      })).count);
      if (!claimed) throw new ConflictException('Turn is already running');
      const previous = options.attachmentFingerprint ? [] : await this.prisma.financeAssistantTurn.findMany({
        where: { chatId, status: 'COMPLETE', OR: [
          { createdAt: { lt: turn.createdAt } },
          { createdAt: turn.createdAt, requestId: { lt: turnId } },
        ] },
        select: { userText: true, assistantText: true },
        orderBy: [{ createdAt: 'desc' }, { requestId: 'desc' }], take: 4,
      });
      const history = previous.reverse().flatMap<ConsumerFinanceAssistantMessage>((item) => [
        { role: 'user', text: item.userText.slice(0, 1200) },
        ...(item.assistantText ? [{ role: 'assistant' as const, text: item.assistantText.slice(0, 1200) }] : []),
      ]);
      signal.throwIfAborted();
      // Cancellation can arrive through a different instance between claim
      // and provider dispatch. Check the durable intent before calling.
      const owned = await this.prisma.financeAssistantTurn.findUniqueOrThrow({ where: key, select: { status: true } });
      if (owned.status !== 'PENDING') {
        controller.abort();
        signal.throwIfAborted();
      }
      let checkpointAt = 120;
      let snapshot = Promise.resolve();
      const checkpoint = (text: string) => {
        if (text.length < checkpointAt) return;
        // Two at most per generation. Keep each write fenced and serialized
        // so an older partial can never replace a newer snapshot.
        checkpointAt = checkpointAt === 120 && text.length < 600 ? 600 : Infinity;
        snapshot = snapshot.then(async () => {
          await this.prisma.financeAssistantTurn.updateMany({
            where: claim, data: { assistantText: text.slice(0, 1200) },
          });
        }).catch(() => undefined);
      };
      const result = await respond(history, chat.mode, signal, checkpoint);
      await snapshot;
      // Do not discard an already obtained result because cancellation raced
      // completion. The absence of a live HTTP subscriber is not cancellation.
      const finished = await this.prisma.financeAssistantTurn.updateMany({
        where: claim,
        data: { assistantText: result.message, result, status: 'COMPLETE' },
      });
      if (!finished.count) throw new ConflictException('Turn is already running');
      return result;
    } catch (error) {
      if (claimed) await this.prisma.financeAssistantTurn.updateMany({
        where: claim,
        data: { status: signal.aborted ? 'CANCELLED' : 'UNKNOWN', assistantText: options.partialText?.().slice(0, 1200) || null },
      });
      throw error;
    } finally {
      if (this.active.get(activeKey) === controller) this.active.delete(activeKey);
    }
  }
}
