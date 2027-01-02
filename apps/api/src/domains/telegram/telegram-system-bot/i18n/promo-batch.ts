import type { TranslationParams } from '@telegram-system/shared';
import { translateBackend } from '../../../../common/i18n/backend-translator';

const en = {
  forward:
    'Forward the posts: each becomes its own promo. Several at once is fine; an album counts as one post.',
  more: 'Posts received: {count}. Forward the next ones.',
  received: 'Posts received: {count}. Add more, or is that all?',
  album: 'The last post is an album: wait until all its photos are taken.',
  limit: 'A batch holds at most {max} posts. The last post was not taken.',
  failed:
    'Could not create the promos. The posts are kept: press the button again.',
  postFailed:
    'This post was not taken. Forward it again: text, photo, video or GIF.',
  postLate:
    'This post is not in the batch: it was already finished or cancelled.',
  cancelled: 'Cancelled. No promos were created.',
  expired: 'This import has expired. Start it again in the app.',
  created: 'Promos created: {count}',
  add: 'Add more',
  finish: 'That’s all, create ({count})',
  cancel: 'Cancel',
  untitled: 'Promo',
};

const ru: Record<keyof typeof en, string> = {
  forward:
    'Перешлите посты: на каждый будет своё промо. Можно сразу несколько, альбом считается одним постом.',
  more: 'Принято постов: {count}. Пересылайте следующие.',
  received: 'Принято постов: {count}. Добавить ещё или это всё?',
  album: 'Последний пост — альбом: дождитесь, пока примутся все его фото.',
  limit: 'В одной пачке не больше {max} постов. Последний пост не принят.',
  failed: 'Не получилось создать промо. Посты сохранены: нажмите ещё раз.',
  postFailed:
    'Этот пост не принят. Перешлите его ещё раз: текст, фото, видео или GIF.',
  postLate: 'Этот пост не вошёл: пачка уже загружена или отменена.',
  cancelled: 'Отменено. Промо не созданы.',
  expired: 'Время импорта вышло. Начните его заново в приложении.',
  created: 'Создано промо: {count}',
  add: 'Добавить ещё',
  finish: 'Всё, загрузить ({count})',
  cancel: 'Отмена',
  untitled: 'Промо',
};

export const translatePromoBatch = (
  locale: string | null | undefined,
  key: keyof typeof en,
  params?: TranslationParams,
) => translateBackend({ en, ru }, locale, key, params);
