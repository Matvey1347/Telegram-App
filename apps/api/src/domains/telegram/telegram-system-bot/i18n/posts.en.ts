import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
export const systemBotPostsEn = {
  title: `${nxIcon('draft')} Posts`,
  addNew: `${nxIcon('add')} Add new`,
  published: `${nxIcon('successful')} Published`,
  scheduled: `${nxIcon('clock')} Scheduled`,
  publishedTitle: `${nxIcon('successful')} Published posts`,
  scheduledTitle: `${nxIcon('clock')} Scheduled posts`,
  noPosts: 'No posts.',
  back: '← Posts',
  publishedNotice: `${nxIcon('successful')} Post published.`,
  unavailable: 'Scheduled post is unavailable',
} as const;
