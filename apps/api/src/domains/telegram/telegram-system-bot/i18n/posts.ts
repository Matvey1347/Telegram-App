import {
  nexeloqIconFallback,
  type NexeloqIconKey,
} from '@telegram-system/shared';
import { translateBackend } from '../../../../common/i18n/backend-translator';
import { systemBotPostsEn } from './posts.en';
import { systemBotPostsRu } from './posts.ru';

const catalog = { en: systemBotPostsEn, ru: systemBotPostsRu };

type SystemBotPostsKey = keyof typeof systemBotPostsEn;

/** Icons come from the shared Nexeloq source, not from the translations. */
const ICON: Partial<Record<SystemBotPostsKey, NexeloqIconKey>> = {
  title: 'draft',
  addNew: 'add',
  published: 'successful',
  scheduled: 'clock',
  publishedTitle: 'successful',
  scheduledTitle: 'clock',
  publishedNotice: 'successful',
};

export function translateSystemBotPosts(
  locale: string | null | undefined,
  key: SystemBotPostsKey,
) {
  const text = translateBackend(catalog, locale, key);
  const icon = ICON[key];
  return icon ? `${nexeloqIconFallback(icon)} ${text}` : text;
}
