import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { gzipSync, gunzipSync } from 'node:zlib';
import {
  crmMessageCustomEmojiIds,
  type ResolvedEmoji,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramCrmMtprotoHandle } from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';

const MAX_COMPRESSED_ASSET_BYTES = 384 * 1024;
const MAX_ASSET_BYTES = 1_500_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const RETAINED_ASSETS_PER_WORKSPACE = 256;
const BACKFILL_PAGE_SIZE = 400;
const BACKFILL_DOWNLOAD_LIMIT = 15;
const DOWNLOAD_BATCH = 5;

type BackfillCursor = { createdAt: Date; id: string };

@Injectable()
export class TelegramCrmEmojiCache {
  constructor(private readonly prisma: PrismaService) {}

  async read(workspaceId: string, ids: string[]) {
    const rows = await this.prisma.telegramCrmEmojiAsset.findMany({
      where: { workspaceId, documentId: { in: ids } },
      select: { documentId: true, payload: true },
    });
    let responseBytes = 0;
    const items: Record<string, ResolvedEmoji> = {};
    for (const { documentId, payload } of rows) {
      if (responseBytes >= MAX_RESPONSE_BYTES) break;
      const json = gunzipSync(payload, { maxOutputLength: MAX_ASSET_BYTES });
      if (responseBytes + json.length > MAX_RESPONSE_BYTES) continue;
      items[documentId] = JSON.parse(json.toString()) as ResolvedEmoji;
      responseBytes += json.length;
    }
    return items;
  }

  async store(workspaceId: string, items: Record<string, ResolvedEmoji>) {
    const data = Object.entries(items).flatMap(([documentId, asset]) => {
      const source = Buffer.from(JSON.stringify(asset));
      if (source.length > MAX_ASSET_BYTES) return [];
      const payload = gzipSync(source);
      return payload.length <= MAX_COMPRESSED_ASSET_BYTES
        ? [{ workspaceId, documentId, payload }]
        : [];
    });
    if (!data.length) return;
    await this.prisma.telegramCrmEmojiAsset.createMany({
      data,
      skipDuplicates: true,
    });
  }

  async prune(workspaceId: string) {
    await this.prisma.$executeRaw`
      DELETE FROM "TelegramCrmEmojiAsset"
      WHERE "workspaceId" = ${workspaceId} AND "documentId" IN (
        SELECT "documentId" FROM "TelegramCrmEmojiAsset"
        WHERE "workspaceId" = ${workspaceId}
        ORDER BY "createdAt" DESC, "documentId" DESC
        OFFSET ${RETAINED_ASSETS_PER_WORKSPACE}
      )
    `;
  }

  /** Continue the stored-history scan inside the existing account sync. */
  async warm(
    workspaceId: string,
    accountId: string,
    cursor: BackfillCursor | null,
    handle: TelegramCrmMtprotoHandle,
  ) {
    if (!handle.getReactionAssets) return;
    const rows = await this.prisma.$queryRaw<
      Array<BackfillCursor & { contentMetadata: Prisma.JsonValue }>
    >`
      SELECT "id", "createdAt", "contentMetadata" FROM "TelegramCrmMessage"
      WHERE "workspaceId" = ${workspaceId} AND "mtprotoAccountId" = ${accountId} AND "deletedAt" IS NULL AND (
        "contentMetadata" @? '$.entities[*] ? (@.type == "customEmoji")'
        OR "contentMetadata" @? '$.reactions[*].emoji ? (@ starts with "custom:")'
        OR "contentMetadata" @? '$.inlineLinks[*][*].iconCustomEmojiId'
      )
      ${cursor ? Prisma.sql`AND ("createdAt", "id") > (${cursor.createdAt}, ${cursor.id})` : Prisma.empty}
      ORDER BY "createdAt", "id"
      LIMIT ${BACKFILL_PAGE_SIZE}
    `;
    const messages = rows.map(({ id, createdAt, contentMetadata }) => ({
      cursor: { id, createdAt },
      assets: crmMessageCustomEmojiIds(contentMetadata),
    }));
    const ids = [...new Set(messages.flatMap((message) => message.assets))];
    const cached = ids.length
      ? await this.prisma.telegramCrmEmojiAsset.findMany({
          where: { workspaceId, documentId: { in: ids } },
          select: { documentId: true },
        })
      : [];
    const seen = new Set(cached.map((asset) => asset.documentId));
    const missing = new Set<string>();
    let nextCursor = cursor;
    for (const message of messages) {
      const additions = message.assets.filter(
        (id) => !seen.has(id) && !missing.has(id),
      );
      // Accept one unusually dense message atomically so it cannot block the scan.
      if (
        missing.size &&
        missing.size + additions.length > BACKFILL_DOWNLOAD_LIMIT
      )
        break;
      for (const id of additions) missing.add(id);
      nextCursor = message.cursor;
    }
    const downloads = [...missing];
    for (let offset = 0; offset < downloads.length; offset += DOWNLOAD_BATCH) {
      const items = await handle.getReactionAssets(
        downloads.slice(offset, offset + DOWNLOAD_BATCH),
      );
      await this.store(workspaceId, items);
    }
    if (nextCursor && nextCursor !== cursor) {
      await this.prisma.telegramCrmAccountSyncState.updateMany({
        where: {
          workspaceId,
          mtprotoAccountId: accountId,
          emojiBackfillMessageId: cursor?.id ?? null,
        },
        data: {
          emojiBackfillMessageId: nextCursor.id,
          emojiBackfillCreatedAt: nextCursor.createdAt,
        },
      });
    }
  }
}
