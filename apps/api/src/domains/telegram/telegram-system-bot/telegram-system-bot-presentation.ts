import type { ResolvedEmoji } from '@telegram-system/shared';
import { storedTelegramIconHtml } from '@api/telegram/shared/bot/telegram-bot-icon-source';
import { nexeloqIconFallback } from '@telegram-system/shared';
import { nexeloqIconHtml } from '@api/telegram/shared/bot/nexeloq-icon-html';
import { renderTelegramCustomEmojiToken } from '@api/telegram/shared/markup/telegram-custom-emoji-markup';

export function systemBotEmoji(
  presentation: ResolvedEmoji | null | undefined,
  fallback: string,
) {
  return presentation?.type === 'unicode' ? presentation.value : fallback;
}

export function systemBotTaskEmoji(taskKey: string) {
  if (taskKey.includes('channels')) return nexeloqIconFallback('channel');
  if (taskKey.includes('post_metrics')) return nexeloqIconFallback('growth');
  if (taskKey.includes('broadcast_stats')) return nexeloqIconFallback('stats');
  if (taskKey.includes('analytics')) return nexeloqIconFallback('total');
  if (taskKey.includes('currencies')) return nexeloqIconFallback('currency');
  return nexeloqIconFallback('settings');
}

type SystemBotStatsSummary = {
  totalBalancePrimary?: number;
  totalBalanceSecondary?: number;
  primaryCurrency?: string;
  secondaryCurrency?: string;
  incomeForPeriod?: number;
  expensesForPeriod?: number;
  profitForPeriod?: number;
  telegramChannelsCount?: number;
  ownChannelsCount?: number;
  externalChannelsCount?: number;
  workspaceMembersCount?: number;
  totalSubscribers?: number;
  activeSubscribersEstimate?: number;
  campaignsCount?: number;
  periodCampaignsCount?: number;
  accountBalances?: Array<{
    name: string;
    currency: string;
    balance: number;
    iconPresentation?: ResolvedEmoji | null;
  }>;
  topOwnChannels?: Array<{
    title: string;
    subscribers: number;
    photoUrl?: string | null;
    iconPresentation?: ResolvedEmoji | null;
  }>;
};

function formatNumber(value: number) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderSystemBotStats(
  workspaceName: string,
  summary: SystemBotStatsSummary,
) {
  const primaryCurrency = escapeHtml(summary.primaryCurrency ?? '');
  const lines = [
    `${nexeloqIconHtml('stats')} <b>${escapeHtml(workspaceName)}</b>`,
    '<b>Finance</b>',
    typeof summary.totalBalancePrimary === 'number'
      ? `${nexeloqIconHtml('money')} Balance: <b>${formatNumber(summary.totalBalancePrimary)} ${primaryCurrency}</b>`.trim()
      : null,
    typeof summary.totalBalanceSecondary === 'number' &&
    summary.secondaryCurrency
      ? `${nexeloqIconHtml('currency')} Secondary: <b>${formatNumber(summary.totalBalanceSecondary)} ${escapeHtml(summary.secondaryCurrency)}</b>`
      : null,
    typeof summary.incomeForPeriod === 'number'
      ? `${nexeloqIconHtml('growth')} Income: ${formatNumber(summary.incomeForPeriod)} ${primaryCurrency}`.trim()
      : null,
    typeof summary.expensesForPeriod === 'number'
      ? `${nexeloqIconHtml('decline')} Expenses: ${formatNumber(summary.expensesForPeriod)} ${primaryCurrency}`.trim()
      : null,
    typeof summary.profitForPeriod === 'number'
      ? `${nexeloqIconHtml(summary.profitForPeriod >= 0 ? 'successful' : 'decline')} Profit: <b>${formatNumber(summary.profitForPeriod)} ${primaryCurrency}</b>`.trim()
      : null,
    '',
    '<b>Channels and audience</b>',
    typeof summary.telegramChannelsCount === 'number'
      ? `${nexeloqIconHtml('channel')} Channels: ${summary.telegramChannelsCount} (own ${summary.ownChannelsCount ?? 0}, external ${summary.externalChannelsCount ?? 0})`
      : null,
    typeof summary.totalSubscribers === 'number'
      ? `${nexeloqIconHtml('users')} Subscribers: ${formatNumber(summary.totalSubscribers)}`
      : null,
    typeof summary.activeSubscribersEstimate === 'number'
      ? `${nexeloqIconHtml('active')} Active audience: ${formatNumber(summary.activeSubscribersEstimate)}`
      : null,
    typeof summary.campaignsCount === 'number'
      ? `${nexeloqIconHtml('campaign')} Campaigns: ${summary.campaignsCount} (${summary.periodCampaignsCount ?? 0} in period)`
      : null,
    typeof summary.workspaceMembersCount === 'number'
      ? `${nexeloqIconHtml('user')} Workspace members: ${summary.workspaceMembersCount}`
      : null,
  ].filter((line): line is string => Boolean(line));

  if (summary.accountBalances?.length) {
    lines.push(
      '',
      '<b>Accounts</b>',
      ...summary.accountBalances
        .slice(0, 5)
        .map(
          (account) =>
            `${systemBotEmoji(account.iconPresentation, nexeloqIconFallback('costs'))} ${escapeHtml(account.name)}: ${formatNumber(account.balance)} ${escapeHtml(account.currency)}`,
        ),
    );
  }
  if (summary.topOwnChannels?.length) {
    lines.push(
      '',
      '<b>Top channels</b>',
      ...summary.topOwnChannels
        .slice(0, 5)
        .map(
          (channel) =>
            `${systemBotEmojiHtml(channel.iconPresentation, nexeloqIconFallback('channel'))} ${escapeHtml(channel.title)}: ${formatNumber(channel.subscribers)} subscribers`,
        ),
    );
  }
  return lines.join('\n');
}

function systemBotEmojiHtml(
  icon: ResolvedEmoji | null | undefined,
  fallback: string,
) {
  const source =
    icon?.type === 'unicode'
      ? icon.telegramCustomEmojiId
        ? renderTelegramCustomEmojiToken(icon.value, icon.telegramCustomEmojiId)
        : icon.value
      : null;
  return storedTelegramIconHtml(source, fallback);
}
