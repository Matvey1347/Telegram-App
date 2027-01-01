import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { normalizeClientLink } from '@telegram-system/shared';
import { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { pageLeadOf } from './telegram-advertiser-own-channel';
import { inspectRegionalChannel } from './telegram-regional-link-verification';
import {
  saveRegionalGridTransaction,
  setRegionalGridPrimary,
  withLivePrimary,
} from './regional-grid-store';

type EditedEntry = { entryId: string; title: string; region: string };
const canonical = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const expiresInMs = 24 * 60 * 60 * 1000;

/** Server-owned inspection records prevent clients from inventing verification results. */
@Injectable()
export class RegionalGridDraftService {
  constructor(
    private readonly db: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly preview: TelegramInvitePreviewService,
  ) {}

  private async scope(userId: string, advertiserId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    if (
      !(await this.db.telegramAdvertiser.findFirst({
        where: { id: advertiserId, workspaceId },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Client not found');
    return { workspaceId, advertiserId };
  }

  async create(userId: string, advertiserId: string) {
    const scope = await this.scope(userId, advertiserId);
    await this.db.telegramAdvertiserRegionalDraft.deleteMany({
      where: { ...scope, expiresAt: { lt: new Date() } },
    });
    return this.db.telegramAdvertiserRegionalDraft.create({
      data: { ...scope, expiresAt: new Date(Date.now() + expiresInMs) },
      select: { id: true },
    });
  }

  async list(userId: string, advertiserId: string) {
    const scope = await this.scope(userId, advertiserId);
    const grids = await this.db.telegramAdvertiserRegionalGrid.findMany({
      where: scope,
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        entries: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            channelId: true,
            region: true,
            isPrimary: true,
            verificationStatus: true,
            channel: { select: { title: true, archivedAt: true } },
            link: { select: { url: true, archivedAt: true } },
          },
        },
      },
    });
    return grids.map((grid) => ({
      ...grid,
      entries: withLivePrimary(grid.entries),
    }));
  }

  async setPrimary(
    userId: string,
    advertiserId: string,
    gridId: string,
    channelId: string,
  ) {
    const scope = await this.scope(userId, advertiserId);
    return setRegionalGridPrimary(this.db, scope, gridId, channelId);
  }

  async inspect(
    userId: string,
    advertiserId: string,
    draftId: string,
    input: { url: string; title: string },
  ) {
    const scope = await this.scope(userId, advertiserId);
    const url = input.url.trim();
    const normalizedUrl = normalizeClientLink(url);
    if (
      !normalizedUrl ||
      !pageLeadOf(url) ||
      url.length > 512 ||
      input.title.length > 160
    )
      throw new BadRequestException('Enter a Telegram channel link and name');
    const entry = await this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT "id" FROM "TelegramAdvertiserRegionalDraft" WHERE "id" = ${draftId} AND "workspaceId" = ${scope.workspaceId} AND "advertiserId" = ${advertiserId} AND "expiresAt" > NOW() FOR UPDATE`;
      if (!locked.length)
        throw new NotFoundException('Regional draft not found');
      await tx.telegramAdvertiserRegionalDraftEntry.deleteMany({
        where: { draftId, normalizedUrl },
      });
      return tx.telegramAdvertiserRegionalDraftEntry.create({
        data: { draftId, normalizedUrl, url, verificationStatus: 'checking' },
        select: { id: true },
      });
    });
    let result: Awaited<ReturnType<typeof inspectRegionalChannel>>;
    try {
      result = await inspectRegionalChannel(
        this.preview,
        input.title,
        url,
        scope.workspaceId,
      );
    } catch (error) {
      await this.db.telegramAdvertiserRegionalDraftEntry.deleteMany({
        where: { id: entry.id },
      });
      throw error;
    }
    if (
      result.state === 'wait' ||
      result.state === 'flood' ||
      result.state === 'mismatch' ||
      result.state === 'invalid'
    ) {
      await this.db.telegramAdvertiserRegionalDraftEntry.deleteMany({
        where: { id: entry.id },
      });
      if (result.state === 'flood') {
        const expiresAt = new Date(
          Date.now() + result.retryAfterSeconds * 1000 + 60 * 60 * 1000,
        );
        await this.db.telegramAdvertiserRegionalDraft.updateMany({
          where: { id: draftId, ...scope, expiresAt: { lt: expiresAt } },
          data: { expiresAt },
        });
      }
      return result;
    }
    const telegramTitle = result.title ?? null;
    const updated =
      await this.db.telegramAdvertiserRegionalDraftEntry.updateMany({
        where: { id: entry.id, verificationStatus: 'checking' },
        data: {
          telegramTitle,
          telegramChatId: result.state === 'known' ? result.channelId : null,
          verificationStatus: result.state === 'known' ? 'match' : 'unknown',
        },
      });
    if (!updated.count) return { state: 'wait' as const, retryAfterSeconds: 1 };
    return { state: result.state, title: telegramTitle, entryId: entry.id };
  }

  async finalize(
    userId: string,
    advertiserId: string,
    draftId: string,
    edits: EditedEntry[],
    primary: number,
  ) {
    const scope = await this.scope(userId, advertiserId);
    if (new Set(edits.map((item) => item.entryId)).size !== edits.length)
      throw new BadRequestException('Duplicate draft entry');
    return this.db.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<
          { id: string }[]
        >`SELECT "id" FROM "TelegramAdvertiserRegionalDraft" WHERE "id" = ${draftId} AND "workspaceId" = ${scope.workspaceId} AND "advertiserId" = ${advertiserId} AND "expiresAt" > NOW() FOR UPDATE`;
        if (!locked.length)
          throw new NotFoundException('Regional draft not found');
        const entries = await tx.telegramAdvertiserRegionalDraftEntry.findMany({
          where: { draftId },
        });
        const rows = edits.map((edit) => {
          const entry = entries.find((row) => row.id === edit.entryId);
          if (!entry)
            throw new BadRequestException('Channel was not inspected');
          if (
            entry.telegramTitle &&
            canonical(entry.telegramTitle) !== canonical(edit.title)
          )
            throw new BadRequestException('Channel name differs from Telegram');
          if (
            entry.verificationStatus !== 'match' &&
            entry.verificationStatus !== 'unknown'
          )
            throw new BadRequestException('Invalid verification state');
          const verificationStatus: 'match' | 'unknown' =
            entry.verificationStatus;
          return {
            title: edit.title,
            region: edit.region,
            url: entry.url,
            telegramChatId: entry.telegramChatId,
            verificationStatus,
          };
        });
        const grid = await saveRegionalGridTransaction(
          tx,
          { ...scope, userId },
          rows,
          primary,
        );
        await tx.telegramAdvertiserRegionalDraft.delete({
          where: { id: draftId },
        });
        return grid;
      },
      { timeout: 30000 },
    );
  }
}
