import type {
  StoredTelegramChannelReference,
  TelegramScheduledMessage,
} from './telegram-mtproto-client-types';
import { Api, type TelegramClient } from 'telegram';

export type TelegramNativeScheduleCheckpoint = {
  pts: number;
  qts: number;
  date: number;
  seq: number;
};

export type NativeSchedulePublicationRead = {
  apiId: string;
  apiHash: string;
  session: string;
  channel: StoredTelegramChannelReference & { telegramChatId: string };
  expectedTelegramUserId: string;
  scheduledMessageIds: string[];
  checkpoint: TelegramNativeScheduleCheckpoint;
  signal?: AbortSignal;
};
export type NativeSchedulePublicationMessages = Array<
  TelegramScheduledMessage & { isScheduled: boolean }
> | null;

type NativeScheduleRead = {
  checkpoint: TelegramNativeScheduleCheckpoint;
  peer: Api.InputPeerChannel;
  scheduledMessageIds: string[];
};

const validMessageId = (value: number) =>
  Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
const maxDifferencePages = 4;

export function parseNativeScheduleCheckpoint(
  value: unknown,
): TelegramNativeScheduleCheckpoint | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { pts, qts, date, seq } = value as Record<string, unknown>;
  if (
    typeof pts !== 'number' ||
    typeof qts !== 'number' ||
    typeof date !== 'number' ||
    typeof seq !== 'number'
  )
    return null;
  const checkpoint = { pts, qts, date, seq };
  return validNativeScheduleCheckpoint(checkpoint) ? checkpoint : null;
}

export function validNativeScheduleCheckpoint(
  value: TelegramNativeScheduleCheckpoint,
) {
  return (
    [value.pts, value.qts, value.date, value.seq].every(
      (part) => Number.isInteger(part) && part >= 0 && part <= 2_147_483_647,
    ) && value.date > 0
  );
}

function advancesCheckpoint(
  previous: TelegramNativeScheduleCheckpoint,
  next: TelegramNativeScheduleCheckpoint,
) {
  return (
    validNativeScheduleCheckpoint(next) &&
    next.pts >= previous.pts &&
    next.qts >= previous.qts &&
    next.date >= previous.date &&
    next.seq >= previous.seq &&
    (next.pts > previous.pts ||
      next.qts > previous.qts ||
      next.date > previous.date ||
      next.seq > previous.seq)
  );
}

/** Read positive queue-to-publication IDs from the authenticated Telegram
 * account's difference. Missing updates, a truncated difference and canceled
 * queue entries provide no publication identity. */
export async function readTelegramNativeScheduleLineage(
  client: Pick<TelegramClient, 'invoke'>,
  { checkpoint, peer, scheduledMessageIds }: NativeScheduleRead,
): Promise<string[] | null> {
  const expected = scheduledMessageIds.map(Number);
  if (
    !validNativeScheduleCheckpoint(checkpoint) ||
    !expected.length ||
    expected.length > 100 ||
    new Set(expected).size !== expected.length ||
    expected.some(
      (id, index) =>
        !validMessageId(id) || String(id) !== scheduledMessageIds[index],
    )
  )
    return null;

  const targets = new Set(expected);
  const publishedByScheduled = new Map<number, number>();
  const scheduledByPublished = new Map<number, number>();
  let current = checkpoint;
  for (let page = 0; page < maxDifferencePages; page += 1) {
    const result = await client.invoke(
      new Api.updates.GetDifference({
        pts: current.pts,
        qts: current.qts,
        date: current.date,
        ptsLimit: 500,
        ptsTotalLimit: 500,
        qtsLimit: 500,
      }),
    );
    if (result instanceof Api.updates.DifferenceTooLong) return null;
    if (result instanceof Api.updates.DifferenceEmpty)
      return expected.every((id) => publishedByScheduled.has(id))
        ? expected.map((id) => String(publishedByScheduled.get(id)))
        : null;
    if (
      !(
        result instanceof Api.updates.Difference ||
        result instanceof Api.updates.DifferenceSlice
      )
    )
      return null;

    for (const update of result.otherUpdates) {
      if (
        !(update instanceof Api.UpdateDeleteScheduledMessages) ||
        !(update.peer instanceof Api.PeerChannel) ||
        !peer.channelId.equals(update.peer.channelId)
      )
        continue;

      const relevant = update.messages.some((id) => targets.has(id));
      if (
        !update.sentMessages ||
        update.sentMessages.length !== update.messages.length
      ) {
        if (relevant) return null;
        continue;
      }
      for (const [index, scheduledId] of update.messages.entries()) {
        const publishedId = update.sentMessages[index];
        if (!validMessageId(scheduledId) || !validMessageId(publishedId)) {
          if (targets.has(scheduledId)) return null;
          continue;
        }
        const previousPublishedId = publishedByScheduled.get(scheduledId);
        const previousScheduledId = scheduledByPublished.get(publishedId);
        if (
          (previousPublishedId !== undefined &&
            previousPublishedId !== publishedId) ||
          (previousScheduledId !== undefined &&
            previousScheduledId !== scheduledId)
        )
          return null;
        publishedByScheduled.set(scheduledId, publishedId);
        scheduledByPublished.set(publishedId, scheduledId);
      }
    }

    if (result instanceof Api.updates.Difference)
      return expected.every((id) => publishedByScheduled.has(id))
        ? expected.map((id) => String(publishedByScheduled.get(id)))
        : null;
    if (!advancesCheckpoint(current, result.intermediateState)) return null;
    current = result.intermediateState;
  }
  return null;
}
