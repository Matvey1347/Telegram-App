import type { FoundClientRecord } from '../telegram-crm/lead-discovery/lead-client-search-store.service';
import type { AgentRunResult } from '../../operations/agents/agent-registry';

export type ClientSearchOutcome = {
  clients: Array<{ record: FoundClientRecord; sourceTitle: string }>;
  newSources: Array<{ title: string }>;
  checkedSources: number;
  /** False when only the known places were looked through. */
  discovered: boolean;
  /** Nothing was saved: the report only shows what a real run would keep. */
  preview: boolean;
};

const line = ({ record, sourceTitle }: ClientSearchOutcome['clients'][number]) =>
  [
    record.title,
    `продукт: ${record.productName || 'не указан'}`,
    `контакт: ${record.person.value}${record.verified ? '' : ' (на странице не подтверждён)'}`,
    `где нашли: ${sourceTitle}`,
  ].join(' · ');

/** Scheduled runs that went well and found nobody stay on the page and are not sent. */
export function clientSearchReport(
  { clients, newSources, checkedSources, discovered, preview }: ClientSearchOutcome,
  scheduled: boolean,
): AgentRunResult {
  const side = (audience: string) =>
    clients.filter(({ record }) => record.audience === audience).map(line);
  const counts = `внутренних ${side('INTERNAL').length}, внешних ${side('EXTERNAL').length}`;
  const where = `Проверено известных мест: ${checkedSources}, добавлено новых: ${newSources.length}.`;
  return {
    title: clients.length
      ? `Новые клиенты: ${clients.length}`
      : 'Новых клиентов нет',
    report: {
      summary: [
        clients.length
          ? `Новых клиентов: ${clients.length} (${counts}).`
          : 'Новых клиентов в этот раз нет.',
        where,
        discovered ? '' : 'Поиск новых мест не удался, повторю в следующий запуск.',
        preview
          ? 'Это пробный запуск, ничего не сохранено.'
          : clients.length
            ? 'Они в CRM на странице лидов. Никому не написано: решаете вы.'
            : '',
      ]
        .filter(Boolean)
        .join(' '),
      sections: [
        { title: 'Внутренние: рекламируют Telegram-каналы', items: side('INTERNAL') },
        { title: 'Внешние: бизнес, сайты, боты', items: side('EXTERNAL') },
        { title: 'Новые места поиска', items: newSources.map(({ title }) => title) },
      ].filter(({ items }) => items.length),
    },
    quiet: scheduled && !clients.length && discovered,
  };
}
