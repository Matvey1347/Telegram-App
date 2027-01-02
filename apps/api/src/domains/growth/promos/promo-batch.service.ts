import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  PromoBatchSettings,
  TelegramPostButtonRows,
  TelegramPostMediaItem,
} from '@telegram-system/shared';
import { leadsFields, lockLeadTypes } from './promo-leads';
import {
  PromosService,
  promoPreviewImageUrl,
  promoPreviewText,
} from './promos.service';

const PROMO_TITLE_MAX_LENGTH = 160;

type PromoBatchPost = {
  text: string;
  plainText?: string | null;
  formattedHtml?: string | null;
  imageUrls: string[];
  mediaItems?: TelegramPostMediaItem[];
  buttonRows: TelegramPostButtonRows;
};

/** The shared title with the number of the post; a batch of one keeps the title as it is. */
export function promoBatchTitle(title: string, index: number, count: number) {
  if (count === 1) return title;
  const number = ` ${index + 1}`;
  return `${title.slice(0, PROMO_TITLE_MAX_LENGTH - number.length)}${number}`;
}

@Injectable()
export class PromoBatchService {
  constructor(private readonly promos: PromosService) {}

  /** Checks the settings while the person is still in the form and keeps only ids of this workspace. */
  async prepare(
    userId: string,
    settings: PromoBatchSettings,
  ): Promise<PromoBatchSettings> {
    const { assignedMemberId, iconId, leads } =
      await this.promos.resolveBatchSettings(userId, settings);
    return {
      title: settings.title.trim(),
      telegramChannelId: settings.telegramChannelId || null,
      advertiserId: settings.advertiserId || null,
      assignedMemberId,
      iconId,
      isClient: settings.isClient ?? false,
      ...leads,
    };
  }

  /** One promo per post, in the transaction that closes the batch. */
  async create(
    tx: Prisma.TransactionClient,
    input: {
      batchId: string;
      workspaceId: string;
      userId: string;
      settings: PromoBatchSettings;
      posts: PromoBatchPost[];
    },
  ) {
    const { workspaceId, settings, posts } = input;
    if (settings.isLeads) await lockLeadTypes(tx, workspaceId);
    const leads = await leadsFields(tx, workspaceId, {
      isLeads: settings.isLeads ?? false,
      isClient: settings.isClient ?? false,
      advertiserId: settings.advertiserId,
      leadTypes: settings.leadTypes ?? [],
    });
    const references = await this.remaining(tx, workspaceId, settings);
    const now = Date.now();
    await tx.promo.createMany({
      data: posts.map((post, index) => ({
        ...settings,
        ...leads,
        ...references,
        id: `${input.batchId}-${index + 1}`,
        workspaceId,
        createdByUserId: input.userId,
        title: promoBatchTitle(settings.title, index, posts.length),
        text: post.text,
        plainText: post.plainText,
        formattedHtml: post.formattedHtml,
        previewText: promoPreviewText(post),
        previewImageUrl: promoPreviewImageUrl(post),
        imageUrls: post.imageUrls,
        mediaItems: post.mediaItems ?? [],
        buttonRows: post.buttonRows,
        // The list shows the newest first; the first post of the batch has to be on top.
        createdAt: new Date(now - index),
      })),
    });
  }

  /** What was deleted since the start is left out, as it would be from a promo saved before that. */
  private async remaining(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    settings: PromoBatchSettings,
  ) {
    const keep = async (
      id: string | null | undefined,
      find: (id: string) => Promise<{ id: string } | null>,
    ) => (id ? ((await find(id))?.id ?? null) : null);
    const select = { id: true } as const;
    return {
      telegramChannelId: await keep(settings.telegramChannelId, (id) =>
        tx.telegramChannel.findFirst({ where: { id, workspaceId }, select }),
      ),
      advertiserId: await keep(settings.advertiserId, (id) =>
        tx.telegramAdvertiser.findFirst({ where: { id, workspaceId }, select }),
      ),
      assignedMemberId: await keep(settings.assignedMemberId, (id) =>
        tx.workspaceMember.findFirst({ where: { id, workspaceId }, select }),
      ),
      iconId: await keep(settings.iconId, (id) =>
        tx.icon.findFirst({ where: { id }, select }),
      ),
    };
  }
}
