import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  normalizeTelegramPostMediaItems,
  type TelegramAdSalePlacementDraftScheduleRequest,
} from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '../../../telegram/shared/markup/telegram-inline-keyboard';
import type { TelegramManagedPostMediaStorageService } from '../telegram-channels/telegram-managed-post-media-storage.service';

const maxDraftBytes = 1_048_576;
const maxDraftItems = 100;

/** Accept only inputs the canonical managed-post create path uses. Preview
 * representations such as plainText and formattedHtml are not effects. */
export function normalizePlacementDraftSchedule(
  draft: TelegramAdSalePlacementDraftScheduleRequest['draft'],
  mediaStorage: TelegramManagedPostMediaStorageService,
) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft))
    throw new BadRequestException('A placement draft is required.');
  const {
    title,
    text,
    icon,
    assignedMemberId,
    imageUrls,
    mediaItems,
    buttonRows,
  } = draft;
  if (
    [title, text, icon, assignedMemberId].some(
      (value) => value != null && typeof value !== 'string',
    ) ||
    (imageUrls != null &&
      (!Array.isArray(imageUrls) ||
        imageUrls.some((url) => typeof url !== 'string'))) ||
    (mediaItems != null && !Array.isArray(mediaItems)) ||
    (buttonRows != null &&
      (!Array.isArray(buttonRows) ||
        buttonRows.some((row) => !Array.isArray(row))))
  )
    throw new BadRequestException('Invalid placement draft.');
  if (
    (imageUrls?.length ?? 0) > maxDraftItems ||
    (mediaItems?.length ?? 0) > maxDraftItems ||
    (buttonRows?.length ?? 0) > maxDraftItems ||
    (buttonRows?.reduce((sum, row) => sum + row.length, 0) ?? 0) >
      maxDraftItems ||
    Buffer.byteLength(
      JSON.stringify({
        title,
        text,
        icon,
        assignedMemberId,
        imageUrls,
        mediaItems,
        buttonRows,
      }),
    ) > maxDraftBytes
  )
    throw new BadRequestException(
      'The placement draft exceeds the content limit.',
    );
  const media = normalizeTelegramPostMediaItems(mediaItems, imageUrls);
  if (media.length > 10)
    throw new BadRequestException(
      'Telegram albums support at most 10 media items.',
    );
  const buttons = normalizeTelegramPostButtonRows(buttonRows);
  if (
    (mediaItems?.length &&
      normalizeTelegramPostMediaItems(mediaItems).length !==
        mediaItems.length) ||
    buttons.reduce((sum, row) => sum + row.length, 0) !==
      (buttonRows?.reduce((sum, row) => sum + row.length, 0) ?? 0) ||
    buttons.some((row) =>
      row.some((button) => !/^(?:https?|tg):\/\//i.test(button.url)),
    ) ||
    (!text?.trim() && !media.length)
  )
    throw new BadRequestException(
      'Provide draft text or media and valid buttons.',
    );
  return {
    title: title?.trim() || null,
    text: text ?? null,
    icon: icon?.trim() || null,
    assignedMemberId: assignedMemberId ?? null,
    ...mediaStorage.persistMediaUrls(media),
    buttonRows: buttons,
  } satisfies Prisma.InputJsonObject;
}
