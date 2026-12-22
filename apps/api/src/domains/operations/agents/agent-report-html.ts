import type { AgentReport } from '@telegram-system/shared';
import { nexeloqIconHtml } from '@api/telegram/shared/bot/nexeloq-icon-html';
import { escapeSystemBotHtml } from '../../telegram/telegram-system-bot/telegram-system-bot-post-preview';

export type AgentReportItem = {
  id: string;
  title: string;
  failed: boolean;
  report: AgentReport | null;
};

const MESSAGE_LIMIT = 3800;
const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** One block per channel; blocks are packed into as few messages as Telegram allows. */
export function agentReportMessages(
  agentName: string,
  items: AgentReportItem[],
  pageUrl?: string,
) {
  const head = `${nexeloqIconHtml('bot')} <b>${escapeSystemBotHtml(agentName)}</b>`;
  const link = pageUrl
    ? `\n\n<a href="${escapeSystemBotHtml(pageUrl)}">Все изменения и откат</a>`
    : '';
  const messages: { text: string; runIds: string[] }[] = [];
  for (const item of items) {
    const block = `\n\n${reportBlock(item)}`;
    const last = messages.at(-1);
    if (last && last.text.length + block.length <= MESSAGE_LIMIT) {
      last.text += block;
      last.runIds.push(item.id);
    } else messages.push({ text: head + block, runIds: [item.id] });
  }
  const last = messages.at(-1);
  if (last) last.text += link;
  return messages;
}

function reportBlock({ title, failed, report }: AgentReportItem) {
  const name = `<b>${escapeSystemBotHtml(cut(title, 120))}</b>`;
  if (failed || !report)
    return `${name}\nНе получилось после нескольких попыток. Следующий запуск по расписанию.`;
  // The summary stays visible, details open on tap.
  const details: string[] = [];
  let left = 2600;
  for (const section of report.sections) {
    const lines = [
      `<b>${escapeSystemBotHtml(cut(section.title, 80))}</b>`,
      ...section.items.map(
        (item) => `• ${escapeSystemBotHtml(cut(item, 400))}`,
      ),
    ];
    const text = lines.join('\n');
    if (text.length > left) break;
    left -= text.length;
    details.push(text);
  }
  return [
    name,
    escapeSystemBotHtml(cut(report.summary, 600)),
    details.length
      ? `<blockquote expandable>${details.join('\n\n')}</blockquote>`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
