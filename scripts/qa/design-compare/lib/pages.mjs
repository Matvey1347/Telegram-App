/**
 * Pages of the Nexeloq web app that are compared. `{channel}` is replaced with a
 * fixture channel id; `route` is the app folder of a dynamic page. A new page.tsx
 * must be added here or to SKIPPED_ROUTES (design-compare.test.mjs).
 */
export const WIDTHS = [1440, 390];

const signedOut = ['/login', '/register', '/forgot-password', '/reset-password'].map((path) => ({ path, public: true }));

const sections = [
  '/', '/finance', '/accounts', '/transactions', '/transfers', '/categories', '/currencies',
  '/telegram-channels', '/telegram-channel-networks', '/publication-calendar', '/telegram-posts', '/ai-posting',
  '/telegram-bots', '/telegram-bots/global-config', '/telegram-user-accounts', '/system-bot/connect',
  '/ad-sales', '/ad-sales/leads', '/ad-campaigns', '/ad-campaigns/mutual-promotion', '/ad-sources', '/promos', '/advertising-channels',
  '/ai', '/ai/agents', '/ai/limits', '/ai/settings', '/ai/usage', '/scheduled-tasks', '/trash',
  '/settings', '/settings/assets', '/settings/ai-usage', '/settings/notifications', '/workspace-members', '/roles', '/account',
].map((path) => ({ path }));

const channelPages = [
  { path: '/ad-sales/sales', route: '/ad-sales/[section]' },
  { path: '/telegram/channels/{channel}', route: '/telegram/channels/[id]' },
  ...['editor', 'calendar', 'ai-posting', 'groups', 'hypotheses'].map((tab) => ({
    path: '/telegram-posts/{channel}/' + tab, route: '/telegram-posts/[channelId]/' + tab,
  })),
];

export const PAGES = [...signedOut, ...sections, ...channelPages];

const NEEDS_RECORD = 'detail page of a record the fixtures do not create';
export const SKIPPED_ROUTES = {
  '/finance/[botId]': 'Groshly mini app, not part of the redesign',
  '/health': 'deployment probe',
  '/telegram-channel-networks/[id]': NEEDS_RECORD,
  '/telegram-bots/[botId]/finance': NEEDS_RECORD,
  '/telegram-bots/[botId]/finance/[section]': NEEDS_RECORD,
  '/ad-campaigns/[id]': NEEDS_RECORD,
  '/ad-sales/campaigns/[saleId]': NEEDS_RECORD,
  '/ad-sales/clients/[contactId]': NEEDS_RECORD,
  '/ad-sales/clients/[contactId]/conversations/[conversationId]': NEEDS_RECORD,
  '/ad-sales/contacts/[contactId]': NEEDS_RECORD,
  '/ad-sales/contacts/[contactId]/conversations/[conversationId]': NEEDS_RECORD,
};
