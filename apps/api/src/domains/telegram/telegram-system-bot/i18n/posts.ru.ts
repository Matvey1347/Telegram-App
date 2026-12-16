import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
import type { systemBotPostsEn } from './posts.en';

export const systemBotPostsRu: Record<keyof typeof systemBotPostsEn, string> = {
  title: `${nxIcon('draft')} Публикации`,
  addNew: `${nxIcon('add')} Добавить`,
  published: `${nxIcon('successful')} Опубликованные`,
  scheduled: `${nxIcon('clock')} Запланированные`,
  publishedTitle: `${nxIcon('successful')} Опубликованные публикации`,
  scheduledTitle: `${nxIcon('clock')} Запланированные публикации`,
  noPosts: 'Публикаций нет.',
  back: '← Публикации',
  publishedNotice: `${nxIcon('successful')} Публикация опубликована.`,
  unavailable: 'Запланированная публикация недоступна',
};
