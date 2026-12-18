/**
 * The only place that names why saving a mutual promotion (VP) is refused.
 * The API throws these codes, the web shows these texts (no code, no
 * correlation id: they are written for the owner).
 */
export const CROSS_PROMOTION_SAVE_REFUSALS = {
  CROSS_PROMOTION_UNSENT_SLOT_CHANGE: {
    status: 400,
    en: "This post has not been published yet, so it can't be moved or removed with this save. Change it in the post's own schedule so Telegram is updated too.",
    ru: "Этот пост ещё не опубликован, поэтому его нельзя перенести или убрать этим сохранением. Измените его в расписании самого поста, чтобы Telegram обновился тоже.",
    uk: "Цей пост ще не опубліковано, тому його не можна перенести чи прибрати цим збереженням. Змініть його в розкладі самого поста, щоб Telegram оновився теж.",
  },
  CROSS_PROMOTION_PLAN_BUSY: {
    status: 409,
    en: "This promotion is being changed right now. Wait a minute and try again.",
    ru: "Этот ВП сейчас изменяется. Подождите минуту и повторите.",
    uk: "Цей ВП зараз змінюється. Зачекайте хвилину й повторіть.",
  },
  CROSS_PROMOTION_PLAN_CANCELLED: {
    status: 400,
    en: "This promotion is cancelled and can no longer be edited.",
    ru: "Этот ВП отменён, его больше нельзя редактировать.",
    uk: "Цей ВП скасовано, його більше не можна редагувати.",
  },
  CROSS_PROMOTION_PLAN_CHANGED: {
    status: 409,
    en: "The promotion changed while you were editing. Reload it and try again.",
    ru: "ВП изменился, пока вы его редактировали. Обновите страницу и повторите.",
    uk: "ВП змінився, поки ви його редагували. Оновіть сторінку й повторіть.",
  },
} as const;

export type CrossPromotionSaveRefusalCode =
  keyof typeof CROSS_PROMOTION_SAVE_REFUSALS;

export const isCrossPromotionSaveRefusal = (
  code: unknown,
): code is CrossPromotionSaveRefusalCode =>
  typeof code === "string" && code in CROSS_PROMOTION_SAVE_REFUSALS;

export const crossPromotionSaveRefusalText = (
  code: CrossPromotionSaveRefusalCode,
  locale: string,
): string => {
  const texts = CROSS_PROMOTION_SAVE_REFUSALS[code];
  return locale === "ru" || locale === "uk" ? texts[locale] : texts.en;
};
