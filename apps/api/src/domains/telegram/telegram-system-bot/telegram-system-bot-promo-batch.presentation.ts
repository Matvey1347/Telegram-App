import { TelegramSystemBotWorkflowStatus } from '@prisma/client';
import {
  nexeloqIconFallback as nxIcon,
  TELEGRAM_SYSTEM_BOT_POST_IMPORT_MAX_POSTS as MAX_POSTS,
} from '@telegram-system/shared';
import { promoBatchTitles } from '../../growth/promos/promo-batch.service';
import { translatePromoBatch as t } from './i18n/promo-batch';
import type { TelegramSystemBotPostWorkflow } from './telegram-system-bot-post-flow.types';
import type { WebsitePostImportPayload } from './telegram-system-bot-post-import.payload';

/** The titles of a large batch do not fit in one message. */
const SHOWN_TITLES = 10;

export type PromoBatchNotice = 'limit' | 'failed';

export const promoBatchPostNotTaken = (
  locale: string | undefined,
  reason: 'postFailed' | 'postLate',
) => `${nxIcon('error')} ${t(locale, reason)}`;

/** The one message of a promo batch in the bot: how many posts are taken and what to do next. */
export function promoBatchBotMessage({
  workflow,
  payload,
  locale,
  notice,
}: {
  workflow: Pick<
    TelegramSystemBotPostWorkflow,
    'id' | 'version' | 'status' | 'step'
  >;
  payload: WebsitePostImportPayload;
  locale?: string;
  notice?: PromoBatchNotice;
}) {
  const count = payload.contents.length;
  const message = (
    lines: Array<string | false | undefined>,
    buttons: Array<[text: string, action: string]> = [],
  ) => ({
    text: lines.filter(Boolean).join('\n\n'),
    reply_markup: {
      inline_keyboard: buttons.map(([text, action]) => [
        {
          text,
          callback_data: `sbi:${workflow.id}:${workflow.version}:${action}`,
        },
      ]),
    },
  });
  if (workflow.status === TelegramSystemBotWorkflowStatus.COMPLETED) {
    const titles = promoBatchTitles(
      payload.promoBatch!.title,
      payload.contents,
    );
    return message([
      `${nxIcon('successful')} ${t(locale, 'created', { count })}`,
      [
        ...titles.slice(0, SHOWN_TITLES),
        ...(count > SHOWN_TITLES ? ['…'] : []),
      ].join('\n'),
    ]);
  }
  if (workflow.status === TelegramSystemBotWorkflowStatus.CANCELLED)
    return message([t(locale, 'cancelled')]);
  if (workflow.status !== TelegramSystemBotWorkflowStatus.ACTIVE)
    return message([t(locale, 'expired')]);
  const full = count >= MAX_POSTS;
  const waiting = workflow.step === 'AWAIT_CONTENT';
  return message(
    [
      notice && `${nxIcon('error')} ${t(locale, notice, { max: MAX_POSTS })}`,
      count
        ? `${nxIcon('successful')} ${t(locale, waiting ? 'more' : 'received', { count })}`
        : `${nxIcon('forward')} ${t(locale, 'forward')}`,
      Boolean(payload.contents.at(-1)?.mediaGroupId) && t(locale, 'album'),
    ],
    [
      ...(count && !waiting && !full
        ? [[`${nxIcon('add')} ${t(locale, 'add')}`, 'add'] as [string, string]]
        : []),
      ...(count
        ? [
            [
              `${nxIcon('successful')} ${t(locale, 'finish', { count })}`,
              'finish',
            ] as [string, string],
          ]
        : []),
      [`${nxIcon('failed')} ${t(locale, 'cancel')}`, 'cancel'],
    ],
  );
}
