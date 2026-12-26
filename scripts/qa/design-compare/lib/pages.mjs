/**
 * Pages of the Nexeloq web app that are compared. `{name}` is replaced with a
 * fixture record id; `route` is the app folder of a dynamic page. A new page.tsx
 * must be added here or to SKIPPED_ROUTES (design-compare.test.mjs).
 */
export const WIDTHS = [1440, 390];

const signedOut = ['/login', '/register', '/forgot-password', '/reset-password'].map((path) => ({ path, public: true }));

const sections = [
  '/', '/analytics', '/finance', '/accounts', '/transactions', '/transfers', '/categories', '/currencies',
  '/telegram-channels', '/telegram-channel-networks', '/publication-calendar', '/telegram-posts', '/telegram-posts/summary', '/ai-posting',
  '/telegram-bots', '/telegram-bots/global-config', '/telegram-user-accounts', '/system-bot/connect',
  '/ad-sales', '/ad-sales/inbox', '/ad-sales/leads', '/ad-campaigns', '/ad-campaigns/mutual-promotion', '/ad-sources', '/promos', '/advertising-channels',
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

/** Detail pages; the placeholders are ids of the records lib/fixtures.cjs creates. */
const recordPages = [
  ['/telegram-channel-networks/{network}', '/telegram-channel-networks/[id]'],
  ['/telegram-bots/{bot}/finance', '/telegram-bots/[botId]/finance'],
  ...['overview', 'ads', 'monetization', 'users', 'integrations'].map((section) => [
    '/telegram-bots/{bot}/finance/' + section, '/telegram-bots/[botId]/finance/[section]',
  ]),
  ['/ad-campaigns/{campaign}', '/ad-campaigns/[id]'],
  ['/ad-sales/campaigns/{sale}', '/ad-sales/campaigns/[saleId]'],
  ['/ad-sales/clients/{contact}', '/ad-sales/clients/[contactId]'],
  ['/ad-sales/clients/{contact}/conversations/{conversation}', '/ad-sales/clients/[contactId]/conversations/[conversationId]'],
  ['/ad-sales/contacts/{contact}', '/ad-sales/contacts/[contactId]'],
  ['/ad-sales/contacts/{contact}/conversations/{conversation}', '/ad-sales/contacts/[contactId]/conversations/[conversationId]'],
].map(([path, route]) => ({ path, route }));

export const PAGES = [...signedOut, ...sections, ...channelPages, ...recordPages];

export const SKIPPED_ROUTES = {
  '/finance/[botId]': 'Groshly mini app, not part of the redesign',
  '/health': 'deployment probe',
};
