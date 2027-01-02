import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  extractAutoPrefilledPostTitle,
  extractFirstEmoji,
  type PromoBatchSettings,
  type TelegramPostButtonRows,
  type TelegramPostMediaItem,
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

/** The checked settings of a started batch: the name for posts without words is always there. */
export type PreparedPromoBatch = PromoBatchSettings & { title: string };

const postWords = (post: Pick<PromoBatchPost, 'text' | 'plainText'>) =>
  post.plainText?.trim() || post.text;

const cutTitle = (title: string, length: number) =>
  // An emoji is not cut in half.
  title.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');

/**
 * The first line of each post that has words, without the emoji at its edge: that one is the icon.
 * A post without words gets the shared name with its number.
 */
export function promoBatchTitles(
  name: string,
  posts: Array<Pick<PromoBatchPost, 'text' | 'plainText'>>,
) {
  return posts.map((post, index) => {
    const line = postWords(post)
      .split(/\r\n?|\n/)
      .map((value) => extractAutoPrefilledPostTitle(value)?.title ?? '')
      .find((title) => /[\p{L}\p{N}]/u.test(title));
    if (line) return cutTitle(line, PROMO_TITLE_MAX_LENGTH).trim();
    if (posts.length === 1) return name;
    const number = ` ${index + 1}`;
    return `${cutTitle(name, PROMO_TITLE_MAX_LENGTH - number.length)}${number}`;
  });
}

@Injectable()
export class PromoBatchService {
  constructor(private readonly promos: PromosService) {}

  /** Checks the settings while the person is still in the form and keeps only ids of this workspace. */
  async prepare(
    userId: string,
    settings: PreparedPromoBatch,
  ): Promise<PreparedPromoBatch> {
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
      settings: PreparedPromoBatch;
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
    const titles = promoBatchTitles(settings.title, posts);
    const emojis = posts.map((post) => extractFirstEmoji(postWords(post)));
    const icons = await this.emojiIcons(tx, workspaceId, input.userId, emojis);
    const now = Date.now();
    await tx.promo.createMany({
      data: posts.map((post, index) => ({
        ...settings,
        ...leads,
        ...references,
        id: `${input.batchId}-${index + 1}`,
        workspaceId,
        createdByUserId: input.userId,
        title: titles[index],
        iconId: icons.get(emojis[index] ?? '') ?? references.iconId,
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

  /** The icons of these emoji. A saved one is taken as it is, a missing one is added to the workspace. */
  private async emojiIcons(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    userId: string,
    emojis: Array<string | null>,
  ) {
    const wanted = [...new Set(emojis.filter((emoji) => emoji !== null))];
    const icons = new Map<string, string>();
    const find = async () => {
      const rows = await tx.icon.findMany({
        where: { workspaceId, type: 'emoji', emoji: { in: wanted } },
        select: { id: true, emoji: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      for (const row of rows) icons.set(row.emoji!, row.id);
    };
    if (!wanted.length) return icons;
    await find();
    const missing = wanted.filter((emoji) => !icons.has(emoji));
    if (!missing.length) return icons;
    // A name taken meanwhile leaves the promo without an icon instead of failing the whole batch.
    await tx.icon.createMany({
      data: missing.map((emoji) => ({
        workspaceId,
        type: 'emoji' as const,
        name: `Promo ${emoji}`,
        emoji,
        createdByUserId: userId,
      })),
      skipDuplicates: true,
    });
    await find();
    return icons;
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
