import type { TelegramAdSaleDescription } from '@telegram-system/shared';

export function adSaleDescriptionPatch(
  dto: Partial<TelegramAdSaleDescription>,
) {
  return {
    ...(dto.returnType === undefined ? {} : { returnType: dto.returnType }),
    ...(dto.returnComment === undefined
      ? {}
      : { returnComment: dto.returnComment?.trim() || null }),
    ...(dto.origin === undefined ? {} : { origin: dto.origin }),
  };
}
