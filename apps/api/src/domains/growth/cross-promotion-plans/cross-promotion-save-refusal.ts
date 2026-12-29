import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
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

/** A failed scheduling as the user may see it: Telegram's own words may name an account or a session. */
export function publicScheduleFailure(error: unknown) {
  const response = error instanceof HttpException && error.getResponse();
  return response &&
    typeof response === 'object' &&
    'code' in response &&
    response.code === 'TELEGRAM_POST_PUBLISH_FAILED'
    ? new BadRequestException({
        code: 'TELEGRAM_POST_PUBLISH_FAILED',
        message:
          'Telegram could not schedule this post. Check its status before trying again.',
      })
    : error;
}
