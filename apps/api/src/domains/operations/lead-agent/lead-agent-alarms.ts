import { reportNumber } from '../agents/agent-report-format';
import type { LeadSnapshot } from './lead-agent-snapshot';

export type LeadAlarm = {
  /** The same trouble keeps the same key, so it is told about once a week. */
  key: string;
  text: string;
  /** The publication agent can look into this channel at once. */
  channelId?: string;
};

const DAY = 86_400_000;
const FALL = 0.25;
const LOSS = 0.03;
const MIN_LOSS = 50;
const SILENT_DAYS = 3;
const MIN_WAITING = 5;
const AI_LIMIT = 0.9;
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** Thresholds, not a model, decide what is an alarm: it must be the same every day. */
export function leadAlarms(data: LeadSnapshot): LeadAlarm[] {
  const alarms: LeadAlarm[] = [];
  for (const channel of data.channels) {
    const { id, title, weekViews, usualViews, week, lastPostAt } = channel;
    const channelId = channel.autopilot ? id : undefined;
    if (
      weekViews !== null &&
      usualViews &&
      channel.weekPosts >= 4 &&
      channel.usualPosts >= 8 &&
      weekViews <= usualViews * (1 - FALL)
    )
      alarms.push({
        key: `views:${id}`,
        channelId,
        text: `${title}: на этой неделе обычный пост за двое суток собирает ${reportNumber(weekViews)} просмотров вместо ${reportNumber(usualViews)}, это на ${percent(1 - weekViews / usualViews)} меньше`,
      });
    const lost = week ? week.opening - week.closing : 0;
    if (week && lost >= MIN_LOSS && lost >= week.opening * LOSS)
      alarms.push({
        key: `subscribers:${id}`,
        channelId,
        text: `${title}: за неделю стало на ${reportNumber(lost)} подписчиков меньше (${percent(lost / week.opening)}), осталось ${reportNumber(week.closing)}`,
      });
    const silent = lastPostAt
      ? Math.floor((data.now.getTime() - lastPostAt.getTime()) / DAY)
      : 0;
    if (channel.autopilot && channel.usualPosts >= 8 && silent >= SILENT_DAYS)
      alarms.push({
        key: `silent:${id}`,
        text: `${title}: автопилот включён, но новых постов нет уже ${silent} дн.`,
      });
  }
  if (data.clients.waiting >= MIN_WAITING)
    alarms.push({
      key: 'clients-waiting',
      text: `Клиенты ждут ответа больше суток (писали за последние 28 дней): ${data.clients.waiting}`,
    });
  const { spent, budget, month } = data.ai;
  if (budget && spent >= budget * AI_LIMIT)
    alarms.push({
      key: `ai-limit:${month}`,
      text: `Расходы на AI дошли до ${percent(spent / budget)} месячного лимита`,
    });
  for (const agent of data.agents)
    if (agent.enabled && agent.failed)
      alarms.push({
        key: `agent:${agent.key}`,
        text: `${agent.name}: последний запуск не получился`,
      });
  return alarms;
}
