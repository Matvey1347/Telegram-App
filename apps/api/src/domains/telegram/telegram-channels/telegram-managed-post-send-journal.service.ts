import { Injectable, Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { createHash } from 'crypto';
import { describeSendFailure } from '@api/telegram/shared/bot/telegram-bot-send-failure';
import { AsyncLocalStorage } from 'node:async_hooks';
import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  assertManagedPostDeliveryActive,
  managedPostDeliveryContext,
} from './telegram-managed-post-delivery-context';
import { isSenderRefusal } from './telegram-sender-refusal';
import {
  CHANNEL_SEND_SLOT_MS,
  RATE_LIMIT_TOKEN_EVIDENCE_MS,
} from './telegram-rate-limit-failover';

export type ManagedPostSendInput = {
  postId: string;
  workspaceId: string;
  channelId: string;
  sourceType: TelegramSourceType;
  sourceId: string;
  ordinal: number;
  payloadHash: string;
};

export const journaledTelegramSend = new AsyncLocalStorage<{
  operationId: string;
  input: ManagedPostSendInput;
}>();

type Rejection = {
  confirmedRejection?: boolean;
  explicitRejected?: boolean;
  errorCode?: number;
  retryAfterSeconds?: number;
  message?: string;
  /** The RPC error name of an MTProto refusal. */
  errorMessage?: string;
  /** The transport failed before its first send request. */
  notSent?: boolean;
};

/** Bounds automatic retries of a failure that happens before every send. */
const MAX_NOT_SENT_ATTEMPTS = 5;

/** An explicit 4xx answer or a failure before every send: nothing was published. */
export function isDefiniteSendRejection(error: unknown): error is Rejection {
  const rejection = error as Rejection | null;
  return Boolean(
    (rejection?.confirmedRejection || rejection?.explicitRejected) &&
    rejection.errorCode &&
    rejection.errorCode >= 400 &&
    rejection.errorCode < 500,
  );
}

export function botPublicationDate(response: unknown) {
  const message = Array.isArray(response) ? response[0] : response;
  const date = (message as { date?: unknown } | null)?.date;
  if (
    typeof date === 'number' &&
    Number.isSafeInteger(date) &&
    date > 0 &&
    date <= 253_402_300_799
  ) {
    return new Date(date * 1000);
  }
}

export class AmbiguousManagedPostSendError extends Error {
  constructor(readonly operationId: string) {
    super('Telegram send outcome is unknown; reconcile before retrying.');
  }
}

export class DeferredManagedPostSendError extends Error {
  constructor(
    readonly operationId: string,
    readonly retryAt: Date | null,
  ) {
    super(
      retryAt
        ? 'Telegram send retry is not due.'
        : 'Telegram rejected this operation permanently.',
    );
  }
}

/** Hash only the request payload; credentials must never enter the journal. */
export function managedPostSendPayloadHash(payload: unknown): string {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') {
      if (value instanceof Date) return value.toISOString();
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, stable(item)]),
      );
    }
    return value;
  };
  return createHash('sha256')
    .update(JSON.stringify(stable(payload)))
    .digest('hex');
}

type PausedOperation = Pick<
  ManagedPostSendInput,
  'sourceType' | 'sourceId' | 'payloadHash'
> & {
  retryAt: Date;
  // When Telegram answered 429: later checks measure the evidence from here.
  updatedAt: Date;
};

@Injectable()
export class TelegramManagedPostSendJournalService {
  private readonly logger = new Logger(
    TelegramManagedPostSendJournalService.name,
  );

  constructor(private readonly prisma: PrismaService) {}

  forPost(input: Omit<ManagedPostSendInput, 'ordinal' | 'payloadHash'>) {
    return <T>(
      ordinal: number,
      payload: unknown,
      call: () => Promise<T>,
      extract: (result: T) => string[],
      legacy?: { payload: unknown; call: () => Promise<T> },
    ) =>
      this.runOperation(
        { ...input, ordinal, payloadHash: managedPostSendPayloadHash(payload) },
        call,
        extract,
        legacy && {
          payloadHash: managedPostSendPayloadHash(legacy.payload),
          call: legacy.call,
        },
      );
  }

  /**
   * Hands an operation that cannot have reached Telegram (SENDER_REFUSED, or
   * READY left by an interrupted failover) to another sender, under the claim.
   * Bot API and MTProto render different requests, so the new payload is stored
   * too, but only while this is the first and only operation of the post: once
   * any part went out, another transport would send the whole post again.
   */
  async switchRefusedSource(
    input: ManagedPostSendInput,
    from: 'SENDER_REFUSED' | 'READY' | 'REJECTED' = 'SENDER_REFUSED',
  ) {
    const context = managedPostDeliveryContext.getStore();
    if (!context || context.postId !== input.postId)
      throw new Error('Publication claim required to switch sender');
    context.signal.throwIfAborted();
    await this.prisma.$transaction(async (tx) => {
      // Serialize against claim renewal, expiry recovery and cancellation.
      await tx.$queryRaw`SELECT id FROM "TelegramManagedPost" WHERE id = ${input.postId} FOR UPDATE`;
      await assertManagedPostDeliveryActive(tx as PrismaService, input.postId);
      const updated = await tx.$executeRaw`
        UPDATE "TelegramManagedPostSendOperation" AS operation
        SET "sourceType" = CAST(${input.sourceType} AS "TelegramSourceType"),
            "sourceId" = ${input.sourceId}, "payloadHash" = ${input.payloadHash}, status = 'READY',
            "retryAt" = NULL, "errorCode" = NULL, "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
        WHERE operation."postId" = ${input.postId}
          AND operation."workspaceId" = ${input.workspaceId}
          AND operation."channelId" = ${input.channelId}
          AND operation.ordinal = ${input.ordinal}
          AND (operation."payloadHash" = ${input.payloadHash}
               OR (operation.ordinal = 0
                   AND operation."sourceType" <> CAST(${input.sourceType} AS "TelegramSourceType")
                   AND NOT EXISTS (
                 SELECT 1 FROM "TelegramManagedPostSendOperation" AS other
                 WHERE other."postId" = operation."postId" AND other.ordinal <> 0
               )))
          AND operation.status = ${from}
          AND (CAST(${from} AS text) <> 'REJECTED' OR operation."errorCode" IN (408, 429))
          AND (operation."sourceType" <> CAST(${input.sourceType} AS "TelegramSourceType")
               OR operation."sourceId" <> ${input.sourceId})
          AND EXISTS (
            SELECT 1 FROM "TelegramManagedPost" AS post
            WHERE post.id = operation."postId" AND post.status = 'PUBLISHING'
              AND post."deliveryClaimOwner" = ${context.owner}
              AND post."deliveryClaimExpiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
          )`;
      if (updated !== 1) throw new Error('Sender cannot be switched');
      context.signal.throwIfAborted();
    });
  }

  async begin(input: ManagedPostSendInput, legacyHash?: string) {
    if (
      !Number.isInteger(input.ordinal) ||
      input.ordinal < 0 ||
      !/^[a-f0-9]{64}$/.test(input.payloadHash)
    ) {
      throw new Error('Invalid Telegram send operation identity');
    }
    await assertManagedPostDeliveryActive(this.prisma, input.postId);
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        id: input.postId,
        workspaceId: input.workspaceId,
        telegramChannelId: input.channelId,
      },
      select: { id: true, updatedAt: true },
    });
    if (!post) throw new Error('Telegram send operation workspace mismatch');
    await this.prisma.telegramManagedPostSendOperation.createMany({
      data: [{ ...input }],
      skipDuplicates: true,
    });
    const where = {
      postId_ordinal: { postId: input.postId, ordinal: input.ordinal },
    };
    let row =
      await this.prisma.telegramManagedPostSendOperation.findUniqueOrThrow({
        where,
      });
    const usedLegacy = Boolean(
      legacyHash &&
      row.payloadHash === legacyHash &&
      row.workspaceId === input.workspaceId &&
      row.channelId === input.channelId,
    );
    if (usedLegacy) input = { ...input, payloadHash: legacyHash! };
    // The sender whose 429 pause this attempt goes around, if it does.
    let paused: PausedOperation | undefined;
    const sameChannel =
      row.workspaceId === input.workspaceId &&
      row.channelId === input.channelId;
    const samePayload = row.payloadHash === input.payloadHash;
    const otherSender =
      row.sourceType !== input.sourceType || row.sourceId !== input.sourceId;
    // Only another transport may bring another payload, and only for the start.
    const otherTransport =
      row.sourceType !== input.sourceType && input.ordinal === 0;
    if (sameChannel && otherSender && (samePayload || otherTransport)) {
      // An acknowledged part is never sent again, whoever sent it; the rest of
      // the post continues with the next sender.
      if (row.status === 'ACKED' && samePayload)
        return {
          key: row.id,
          acknowledged: true,
          messageIds: row.messageIds,
          usedLegacy,
        };
      // A definite sender refusal hands the operation over, under the claim.
      // READY was never started, so a claim interrupted right after a switch
      // may continue with whichever sender the next attempt selects.
      // A confirmed 429 was never sent either: the claim may hand it to a
      // reserve while the token is paused, and any sender once the pause is over.
      const limited =
        row.status === 'REJECTED' && row.errorCode === 429
          ? managedPostDeliveryContext
              .getStore()
              ?.rateLimited?.has(`${row.sourceType}:${row.sourceId}`) ||
            (row.retryAt !== null && row.retryAt <= new Date())
          : false;
      if (
        row.status === 'REJECTED' &&
        row.errorCode === 429 &&
        !limited &&
        row.retryAt
      )
        throw new DeferredManagedPostSendError(row.id, row.retryAt);
      if (
        row.status === 'SENDER_REFUSED' ||
        row.status === 'READY' ||
        limited ||
        (row.status === 'REJECTED' && row.errorCode === 408)
      ) {
        await this.switchRefusedSource(
          input,
          row.status as 'SENDER_REFUSED' | 'READY' | 'REJECTED',
        );
        if (row.errorCode === 429 && row.retryAt)
          paused = {
            sourceType: row.sourceType,
            sourceId: row.sourceId,
            payloadHash: row.payloadHash,
            retryAt: row.retryAt,
            updatedAt: row.updatedAt,
          };
        row =
          await this.prisma.telegramManagedPostSendOperation.findUniqueOrThrow({
            where,
          });
      }
    }
    if (
      row.payloadHash !== input.payloadHash ||
      row.workspaceId !== input.workspaceId ||
      row.channelId !== input.channelId ||
      row.sourceType !== input.sourceType ||
      row.sourceId !== input.sourceId
    ) {
      throw new AmbiguousManagedPostSendError(row.id);
    }
    if (row.status === 'ACKED')
      return {
        key: row.id,
        acknowledged: true,
        messageIds: row.messageIds,
        usedLegacy,
      };
    if (row.status === 'BLOCKED' || row.status === 'SENDER_REFUSED')
      throw new DeferredManagedPostSendError(row.id, null);
    const now = new Date();
    if (row.status === 'REJECTED' && row.retryAt && row.retryAt > now)
      throw new DeferredManagedPostSendError(row.id, row.retryAt);
    const claimed =
      await this.prisma.telegramManagedPostSendOperation.updateMany({
        where: {
          id: row.id,
          // Another executor may have handed the operation over since the read.
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          payloadHash: input.payloadHash,
          status: { in: ['READY', 'REJECTED'] },
          OR: [{ retryAt: null }, { retryAt: { lte: now } }],
        },
        data: {
          status: 'STARTED',
          startedAt: now,
          ...(productionOperatorRequest.getStore()
            ? { relayStartedAt: null, relayPostRevision: post.updatedAt }
            : {}),
          retryAt: null,
          errorCode: null,
          attemptCount: { increment: 1 },
        },
      });
    if (claimed.count !== 1) throw new AmbiguousManagedPostSendError(row.id);
    return {
      key: row.id,
      acknowledged: false,
      messageIds: [] as string[],
      paused,
      usedLegacy,
    };
  }

  async confirmed(
    key: string,
    messageIds: string[],
    telegramPublishedAt?: Date,
  ) {
    if (!messageIds.length || messageIds.some((id) => !/^\d+$/.test(id)))
      throw new Error('Invalid Telegram acknowledgement');
    const result =
      await this.prisma.telegramManagedPostSendOperation.updateMany({
        where: { id: key, status: 'STARTED' },
        data: {
          status: 'ACKED',
          messageIds,
          confirmedAt: new Date(),
          ...(telegramPublishedAt && { telegramPublishedAt }),
          retryAt: null,
          errorCode: null,
        },
      });
    if (result.count === 1) return;
    if (productionOperatorRequest.getStore()) {
      const stored =
        await this.prisma.telegramManagedPostSendOperation.findFirst({
          where: {
            id: key,
            status: 'ACKED',
            messageIds: { equals: messageIds },
          },
          select: { id: true },
        });
      if (stored) return;
    }
    throw new AmbiguousManagedPostSendError(key);
  }

  async rejected(key: string, error: Rejection) {
    const delivery = managedPostDeliveryContext.getStore();
    // Whatever stopped the Premium account, nothing was sent and it is no
    // verdict on the post: the bot takes over in the same claim.
    if (delivery?.premiumFirst && delivery.premiumSender) {
      await this.prisma.telegramManagedPostSendOperation.updateMany({
        where: { id: key, status: 'STARTED' },
        data: {
          status: 'SENDER_REFUSED',
          errorCode: error.errorCode ?? null,
          retryAt: null,
        },
      });
      return;
    }
    if (error.notSent) {
      const exhausted =
        await this.prisma.telegramManagedPostSendOperation.updateMany({
          where: {
            id: key,
            status: 'STARTED',
            attemptCount: { gte: MAX_NOT_SENT_ATTEMPTS },
          },
          data: { status: 'BLOCKED', errorCode: 408, retryAt: null },
        });
      if (exhausted.count) return;
    }
    const retryable = error.errorCode === 429 || error.notSent === true;
    const seconds = Number.isFinite(error.retryAfterSeconds)
      ? Math.max(1, Math.min(error.retryAfterSeconds!, 86400))
      : 30;
    await this.prisma.telegramManagedPostSendOperation.updateMany({
      where: { id: key, status: 'STARTED' },
      data: {
        // A sender refusal (revoked token, bot removed, no right to post) is not
        // a content refusal: a later slice may hand the operation to another bot.
        status: retryable
          ? 'REJECTED'
          : isSenderRefusal(error)
            ? 'SENDER_REFUSED'
            : 'BLOCKED',
        errorCode: error.errorCode ?? null,
        // Nothing was sent: the next dispatcher pass may retry, no added delay.
        retryAt: retryable
          ? new Date(Date.now() + (error.notSent ? 0 : seconds * 1000))
          : null,
      },
    });
  }

  async unknown(key: string) {
    await this.prisma.telegramManagedPostSendOperation.updateMany({
      where: { id: key, status: 'STARTED' },
      data: { status: 'UNKNOWN', retryAt: null },
    });
  }

  /** Senders (BOT:<id>) that definitively refused a part of this post. */
  async refusedSenders(postId: string, workspaceId: string, channelId: string) {
    const rows = await this.prisma.telegramManagedPostSendOperation.findMany({
      where: { postId, workspaceId, channelId, status: 'SENDER_REFUSED' },
      select: { sourceType: true, sourceId: true },
    });
    return [...new Set(rows.map((row) => `${row.sourceType}:${row.sourceId}`))];
  }

  /** Senders (BOT:<id>) whose operation of this post got a confirmed 429. */
  async rateLimitedSenders(
    postId: string,
    workspaceId: string,
    channelId: string,
  ) {
    const rows = await this.prisma.telegramManagedPostSendOperation.findMany({
      where: {
        postId,
        workspaceId,
        channelId,
        status: 'REJECTED',
        errorCode: 429,
      },
      select: {
        sourceType: true,
        sourceId: true,
        retryAt: true,
        updatedAt: true,
      },
    });
    return {
      senders: [
        ...new Set(rows.map((row) => `${row.sourceType}:${row.sourceId}`)),
      ],
      // The pause Telegram asked for, not what is left of it by now.
      // retry_after is whole seconds; the two stamps differ by a few ms.
      pauseMs:
        Math.round(
          Math.max(
            0,
            ...rows.map((row) =>
              row.retryAt ? row.retryAt.getTime() - row.updatedAt.getTime() : 0,
            ),
          ) / 1000,
        ) * 1000,
    };
  }

  /** The same token was limited in another channel just now: a token-wide limit. */
  async tokenRateLimitedElsewhere(
    sourceId: string,
    channelId: string,
    now = new Date(),
  ) {
    const row = await this.prisma.telegramManagedPostSendOperation.findFirst({
      where: {
        sourceType: 'BOT',
        sourceId,
        channelId: { not: channelId },
        status: 'REJECTED',
        errorCode: 429,
        updatedAt: {
          gte: new Date(now.getTime() - RATE_LIMIT_TOKEN_EVIDENCE_MS),
        },
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  /** No send of this channel started within its one-second pace. */
  async channelSlotFree(channelId: string, now = new Date()) {
    const row = await this.prisma.telegramManagedPostSendOperation.findFirst({
      where: {
        channelId,
        // A refused or rejected request is not a delivered message; an
        // uncertain one may be.
        status: { in: ['STARTED', 'ACKED', 'UNKNOWN'] },
        // Late confirmations count too: a slow send ends inside the second.
        OR: [
          { startedAt: { gt: new Date(now.getTime() - CHANNEL_SEND_SLOT_MS) } },
          {
            confirmedAt: { gt: new Date(now.getTime() - CHANNEL_SEND_SLOT_MS) },
          },
        ],
      },
      select: { id: true },
    });
    return !row;
  }

  async summarise(postId: string, workspaceId: string, channelId: string) {
    const rows = await this.prisma.telegramManagedPostSendOperation.findMany({
      where: { postId, workspaceId, channelId },
      orderBy: { ordinal: 'asc' },
      select: {
        status: true,
        sourceType: true,
        retryAt: true,
        startedAt: true,
        createdAt: true,
      },
    });
    // The transport that delivered a part: only it can continue the post.
    const acceptedVia = rows.find((row) => row.status === 'ACKED')?.sourceType;
    const uncertain = rows.filter(
      (row) => row.status === 'UNKNOWN' || row.status === 'STARTED',
    );
    if (uncertain.length)
      return {
        state: 'UNKNOWN' as const,
        retryAt: null,
        // When the oldest unresolved send left; legacy rows lack startedAt.
        since: new Date(
          Math.min(
            ...uncertain.map((row) =>
              (row.startedAt ?? row.createdAt).getTime(),
            ),
          ),
        ),
      };
    if (
      rows.some(
        (row) => row.status === 'BLOCKED' || row.status === 'SENDER_REFUSED',
      )
    )
      return {
        state: 'BLOCKED' as const,
        acceptedVia,
        retryAt: null,
        // Only senders refused: another sender may still take the post.
        senderRefused: rows.every((row) => row.status !== 'BLOCKED'),
      };
    const retryAt = rows
      .filter((row) => row.status === 'REJECTED' && row.retryAt)
      .map((row) => row.retryAt!)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    if (retryAt) return { state: 'RETRY' as const, acceptedVia, retryAt };
    return {
      acceptedVia,
      state:
        rows.length && rows.every((row) => row.status === 'ACKED')
          ? ('ACKED' as const)
          : ('READY' as const),
      retryAt: null,
    };
  }

  async runOperation<T>(
    input: ManagedPostSendInput,
    call: () => Promise<T>,
    extract: (result: T) => string[],
    legacy?: { payloadHash: string; call: () => Promise<T> },
  ) {
    const operator = productionOperatorRequest.getStore();
    if (operator?.acknowledgedActor) {
      await assertManagedPostDeliveryActive(this.prisma, input.postId);
      const receipt =
        await this.prisma.telegramManagedPostSendOperation.findFirst({
          where: {
            ...input,
            payloadHash: {
              in: [input.payloadHash, ...(legacy ? [legacy.payloadHash] : [])],
            },
            status: 'ACKED',
          },
          select: { messageIds: true },
        });
      if (!receipt || !operator.remainingAckOrdinals?.delete(input.ordinal))
        throw new Error(
          'The current rendered operation has no acknowledged receipt',
        );
      return receipt.messageIds;
    }
    const attempt = await this.begin(input, legacy?.payloadHash);
    if (attempt.acknowledged) return attempt.messageIds;
    // A failed fence before invoking the transport is a definite non-send.
    try {
      await assertManagedPostDeliveryActive(this.prisma, input.postId);
    } catch (error) {
      await this.prisma.telegramManagedPostSendOperation.updateMany({
        where: { id: attempt.key, status: 'STARTED' },
        data:
          attempt.paused && attempt.paused.retryAt > new Date()
            ? // Back to the paused sender: the next claim must not call it early.
              { status: 'REJECTED', errorCode: 429, ...attempt.paused }
            : // 408 is a definite non-send: the next claim may use any sender.
              {
                status: 'REJECTED',
                errorCode: 408,
                retryAt: new Date(Date.now() + 30_000),
              },
      });
      throw error;
    }
    try {
      const response = await journaledTelegramSend.run(
        {
          operationId: attempt.key,
          input:
            attempt.usedLegacy && legacy
              ? { ...input, payloadHash: legacy.payloadHash }
              : input,
        },
        attempt.usedLegacy && legacy ? legacy.call : call,
      );
      const ids = extract(response);
      const telegramPublishedAt =
        input.sourceType === TelegramSourceType.BOT
          ? botPublicationDate(response)
          : undefined;
      await this.confirmed(attempt.key, ids, telegramPublishedAt);
      return ids;
    } catch (error) {
      if (isDefiniteSendRejection(error)) {
        await this.rejected(attempt.key, error);
      } else {
        this.logger.warn(
          `Telegram send outcome unknown post=${input.postId} ordinal=${input.ordinal} ${describeSendFailure(error)}`,
        );
        await this.unknown(attempt.key);
      }
      throw error;
    }
  }
}
