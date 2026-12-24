import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  CROSS_PROMOTION_SAVE_REFUSALS,
  type CrossPromotionSaveRefusalCode,
} from '@telegram-system/shared';

/** The refusal of a VP save: one code, one status, one text (English fallback; clients translate the code). */
export const saveRefusal = (code: CrossPromotionSaveRefusalCode) => {
  const { status, en } = CROSS_PROMOTION_SAVE_REFUSALS[code];
  const payload = { code, message: en };
  return status === 409
    ? new ConflictException(payload)
    : new BadRequestException(payload);
};
