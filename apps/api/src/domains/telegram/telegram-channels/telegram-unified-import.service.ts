import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import type {
  TelegramUnifiedImportManifest,
  TelegramUnifiedImportPreview,
  TelegramUnifiedImportResult,
  TelegramUnifiedImportSectionResult,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';
import { buildUnifiedImportPreviewSections } from './telegram-unified-import-preview';
import type { TelegramUnifiedImportProgressCallback } from './telegram-unified-import-progress';
import {
  applyUnifiedImportRows,
  type UnifiedImportHooks,
} from './telegram-unified-import-apply';
import { normalizeUnifiedImportManifest } from './telegram-unified-import-normalize';

import { readImportedEditorialCatalog } from './telegram-unified-import-editorial';

type SectionKey = TelegramUnifiedImportSectionResult['key'];

export function unifiedImportHash(manifest: TelegramUnifiedImportManifest) {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

@Injectable()
export class TelegramUnifiedImportService {
  constructor(
    readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceService,
    readonly groups: TelegramPostGroupsService,
    readonly commands: TelegramManagedPostCommandService,
    readonly history: TelegramManagedPostHistoryService,
    readonly moves: TelegramManagedPostMoveService,
    readonly publication: TelegramManagedPostPublicationService,
    readonly hypotheses: TelegramContentHypothesesService,
  ) {}

  private async context(userId: string, channelId: string) {
    const membership =
      await this.workspaces.resolveWorkspaceMembershipForUser(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: {
        id: channelId,
        workspaceId: membership.workspaceId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    return membership.workspaceId;
  }

  async preview(
    userId: string,
    channelId: string,
    manifest: TelegramUnifiedImportManifest,
  ): Promise<TelegramUnifiedImportPreview> {
    const sourceManifest = manifest;
    manifest = normalizeUnifiedImportManifest(manifest);
    const workspaceId = await this.context(userId, channelId);
    if (manifest.version !== 1)
      throw new BadRequestException('Unsupported unified import version');
    const editorialUpdates = manifest.posts?.some((row) => row.editorial && row.action === 'UPDATE');
    const deleteGroups = manifest.delete?.groups ?? [];
    const deleteHypotheses = manifest.delete?.hypotheses ?? [];
    const deletePosts = manifest.delete?.posts ?? [];
    const groupIds = [
      ...(manifest.groups ?? []).flatMap((row) => (row.id ? [row.id] : [])),
      ...deleteGroups.map((row) => row.id),
    ];
    const postIds = [
      ...(manifest.posts ?? []).flatMap((row) => (row.id ? [row.id] : [])),
      ...(manifest.schedule ?? []).flatMap((row) =>
        row.postId ? [row.postId] : [],
      ),
      ...deletePosts.map((row) => row.id),
    ];
    const hypothesisIds = [
      ...(manifest.hypotheses ?? []).flatMap((row) => (row.id ? [row.id] : [])),
      ...deleteHypotheses.map((row) => row.id),
    ];
    const slotIds = (manifest.schedule ?? []).flatMap((row) =>
      row.slotId ? [row.slotId] : [],
    );
    const [
      existingGroups,
      existingPosts,
      existingHypotheses,
      existingSlots,
      scheduleAssignment,
      editorialCatalog,
    ] = await Promise.all([
      groupIds.length
        ? this.prisma.postGroup.findMany({
            where: {
              id: { in: groupIds },
              workspaceId,
              telegramChannelId: channelId,
            },
            select: { id: true, title: true, description: true, icon: true },
          })
        : [],
      postIds.length
        ? this.prisma.telegramManagedPost.findMany({
            where: {
              id: { in: postIds },
              workspaceId,
              telegramChannelId: channelId,
            },
            select: {
              id: true,
              title: true,
              text: true,
              imageUrls: true,
              icon: true,
              status: true,
              scheduledAt: true,
              ...(editorialUpdates && {
                origin: true,
                group: { select: { isSystem: true, systemKey: true } },
                postBatchDelivery: { select: { id: true } },
                mutualPromotionDelivery: { select: { id: true } },
                _count: { select: { adSalePlacements: true } },
              }),
              publicationSlot: {
                select: { id: true, kind: true, title: true },
              },
            },
          })
        : [],
      hypothesisIds.length
        ? this.prisma.telegramContentHypothesis.findMany({
            where: {
              id: { in: hypothesisIds },
              workspaceId,
              telegramChannelId: channelId,
            },
            select: {
              id: true,
              name: true,
              description: true,
              status: true,
              conclusion: true,
              icon: { select: { emoji: true } },
            },
          })
        : [],
      slotIds.length
        ? this.prisma.telegramPublicationScheduleSlot.findMany({
            where: { id: { in: slotIds }, schedule: { workspaceId } },
            select: { id: true, scheduleId: true, kind: true, title: true },
          })
        : [],
      this.prisma.telegramChannelPublicationScheduleAssignment.findFirst({
        where: { workspaceId, channelId },
        select: {
          scheduleId: true,
          selectionMode: true,
          selectedSlots: { select: { slotId: true } },
        },
      }),
      manifest.posts?.some((post) => post.editorial)
        ? readImportedEditorialCatalog(this.prisma, workspaceId, channelId)
        : undefined,
    ]);
    const iconIds = [
      ...(manifest.posts ?? []).map((post) => post.icon),
      ...existingPosts.map((post) => post.icon),
    ].filter(
      (value): value is string =>
        typeof value === 'string' &&
        Boolean(value) &&
        !/\p{Extended_Pictographic}/u.test(value),
    );
    const icons = iconIds.length
      ? await this.prisma.icon.findMany({
          where: {
            id: { in: [...new Set(iconIds)] },
            OR: [{ workspaceId }, { workspaceId: null }],
          },
          select: {
            id: true,
            type: true,
            name: true,
            emoji: true,
            imageUrl: true,
          },
        })
      : [];
    const sections = buildUnifiedImportPreviewSections(manifest, {
      existingGroups,
      existingPosts,
      existingHypotheses,
      existingSlots,
      scheduleAssignment,
      editorialCatalog,
      iconPresentationsById: new Map(
        icons.flatMap((icon) => {
          const presentation = iconToResolvedEmoji(icon);
          return presentation ? [[icon.id, presentation] as const] : [];
        }),
      ),
    });
    return {
      version: 1,
      manifestHash: unifiedImportHash(sourceManifest),
      valid: sections.every((section) => section.invalidCount === 0),
      sections,
    };
  }

  /** Checks the manifest again and returns the rows that are left to do. */
  async prepare(
    userId: string,
    channelId: string,
    source: TelegramUnifiedImportManifest,
    expectedHash: string,
  ) {
    const preview = await this.preview(userId, channelId, source);
    if (!expectedHash || expectedHash !== preview.manifestHash)
      throw new BadRequestException('Manifest changed after preview');
    if (!preview.valid)
      throw new BadRequestException({
        message: 'Unified import has validation errors',
        preview,
      });
    const items = (key: SectionKey) =>
      preview.sections.find((section) => section.key === key)?.items ?? [];
    const manifest = normalizeUnifiedImportManifest(source);
    // The preview leaves out updates that would change nothing.
    for (const key of ['groups', 'hypotheses'] as const) {
      const changing = new Set(items(key).map((item) => item.ref));
      for (const row of manifest[key] ?? [])
        if (row.action === 'UPDATE' && !changing.has(row.ref))
          row.imported = true;
    }
    const scheduled = items('schedule');
    manifest.schedule = (manifest.schedule ?? []).map((row, index) => {
      if (row.action !== 'UNSCHEDULE') return row;
      const item = scheduled[index];
      return {
        ...row,
        scheduledAt: row.scheduledAt ?? item?.scheduledAt ?? undefined,
        slotId: row.slotId ?? item?.slotId ?? undefined,
        slotKind: row.slotKind ?? item?.slotKind ?? undefined,
      };
    });
    return { manifest, manifestHash: preview.manifestHash };
  }

  /** Carries out a prepared manifest and marks the finished rows in it. */
  async carryOut(
    userId: string,
    channelId: string,
    manifest: TelegramUnifiedImportManifest,
    hooks?: UnifiedImportHooks,
  ) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    return applyUnifiedImportRows(
      this,
      { userId, channelId, workspaceId },
      manifest,
      hooks,
    );
  }

  async apply(
    userId: string,
    channelId: string,
    source: TelegramUnifiedImportManifest,
    expectedHash: string,
    onProgress?: TelegramUnifiedImportProgressCallback,
    signal?: AbortSignal,
  ): Promise<TelegramUnifiedImportResult> {
    const { manifest, manifestHash } = await this.prepare(
      userId,
      channelId,
      source,
      expectedHash,
    );
    const sections = await this.carryOut(userId, channelId, manifest, {
      onProgress,
      signal,
    });
    return { manifestHash, manifest, sections };
  }
}
