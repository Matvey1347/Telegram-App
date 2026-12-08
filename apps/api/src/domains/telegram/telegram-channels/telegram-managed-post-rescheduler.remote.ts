import { telegramPostsBadRequest } from './telegram-posts.errors';
import type { TelegramManagedPost } from '@prisma/client';
import { exactNativeScheduleMatches, nativePostContentMatch } from './telegram-managed-post-rescheduler-repair';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import { AsyncLocalStorage } from 'node:async_hooks';
import { recoveryAuthorization } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { RescheduleChannelScheduledPostProgress } from '@telegram-system/shared';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

type RemotePost = {
  sourceId: string | null;
  scheduleMode: string | null;
  scheduledAt: Date | null;
  createdAt?: Date;
  telegramScheduledMessageIds: string[];
};

export type ReschedulerAccountContext = {
  credentials?: ReturnType<TelegramChannelAccessService['accountCredentials']>;
  scheduledIds: Set<string>;
  scheduledMessages?: Awaited<
    ReturnType<TelegramMtprotoClient['getScheduledHistory']>
  >;
  // An alternate publisher may confirm IDs positively. Its omissions cannot
  // establish absence from the original sender's queue.
  confirmationOnlyScheduledMessages?: Awaited<
    ReturnType<TelegramMtprotoClient['getScheduledHistory']>
  >;
  error?: string;
};

type ProgressHandler = (
  item: RescheduleChannelScheduledPostProgress,
  current: number,
  total: number,
) => void;

type RemoteDependencies = {
  access: TelegramChannelAccessService;
  mtprotoClient: TelegramMtprotoClient;
};

export async function loadTelegramScheduledQueues(
  deps: RemoteDependencies,
  input: {
    workspaceId: string;
    channelId: string;
    channelReference: ReturnType<
      TelegramChannelAccessService['mtprotoChannelReference']
    >;
    posts: Array<
      RemotePost &
        Pick<TelegramManagedPost, 'text' | 'imageUrls' | 'mediaItems'>
    >;
    total: number;
    verifyPastScheduledIdentity?: boolean;
    originalSenderOnly?: boolean;
    expectedSenders?: ReadonlyMap<string, string>;
    onProgress?: ProgressHandler;
  },
) {
  const nativePosts = input.posts.filter(
    (post) =>
      post.scheduleMode !== 'LOCAL' ||
      !post.scheduledAt ||
      post.scheduledAt <= new Date(),
  );
  const accountIds = [
    ...new Set(nativePosts.map((post) => post.sourceId ?? '')),
  ];
  const accountContexts = new Map<string, ReschedulerAccountContext>();
  let remoteScheduledCount = 0;
  const queueByReader = new Map<
    string,
    ReturnType<TelegramMtprotoClient['getScheduledHistory']>
  >();
  const readQueue = (
    credentials: NonNullable<ReschedulerAccountContext['credentials']>,
    verifyPublishing = false,
  ) => {
    let queue = queueByReader.get(credentials.session);
    if (!queue) {
      queue = deps.mtprotoClient
        .getScheduledHistory({
          ...credentials,
          channel: input.channelReference,
          ...(verifyPublishing ? { requirePostingAccess: true, requireDeletionAccess: true } : {}),
        })
        .then((messages) => {
          remoteScheduledCount += messages.length;
          return messages;
        });
      queueByReader.set(credentials.session, queue);
    }
    return queue;
  };
  input.onProgress?.(
    {
      stage: 'LOADING_TELEGRAM_SCHEDULE',
      message: `Loaded ${input.total} local scheduled posts; requesting Telegram's current scheduled queue.`,
    },
    0,
    input.total,
  );

  const allowAlternatePublisher = !input.originalSenderOnly && !recoveryAuthorization.getStore();
  let readerId: string | undefined;
  let readerCredentials: ReschedulerAccountContext['credentials'];
  let confirmation: ReschedulerAccountContext['scheduledMessages'];
  const publisherQueues: NonNullable<ReschedulerAccountContext['scheduledMessages']>[] = [];
  const queuesBySource = new Map<string, NonNullable<ReschedulerAccountContext['scheduledMessages']>>();
  const verifiedPublishers = new Map<RemotePost, string>();
  const accounts = new Map<string, ReturnType<TelegramChannelAccessService['connectedAccount']>>();
  const readAccount = (accountId: string) => {
    let account = accounts.get(accountId);
    if (!account) {
      account = deps.access.connectedAccount(input.workspaceId, input.channelId, accountId || undefined).then(account => {
        if (input.expectedSenders && nativePosts.some(post => post.scheduleMode === 'TELEGRAM_NATIVE' && (post.sourceId ?? '') === accountId) &&
          (account.id !== accountId || !input.expectedSenders.get(accountId) || account.telegramUserId !== input.expectedSenders.get(accountId)))
          throw new Error('The captured native Telegram sender is no longer available');
        return account;
      });
      accounts.set(accountId, account);
    }
    return account;
  };
  if (nativePosts.length && !input.originalSenderOnly) {
    const publisherIds = await deps.access.recoveryPublisherIds(input.workspaceId, input.channelId)
      .catch(() => []);
    const pending = new Set(nativePosts.filter((post) =>
      post.scheduleMode !== 'LOCAL' && post.scheduledAt &&
      (input.verifyPastScheduledIdentity || post.scheduledAt > new Date()),
    ));
    for (const publisherId of publisherIds) {
      try {
        const credentials = deps.access.accountCredentials(await readAccount(publisherId));
        readerCredentials ??= credentials;
        const messages = await readQueue(credentials, allowAlternatePublisher);
        if (!confirmation) {
          readerId = publisherId;
          readerCredentials = credentials;
          confirmation = messages;
        }
        publisherQueues.push(messages);
        queuesBySource.set(publisherId, messages);
        for (const post of pending) {
          if (exactNativeScheduleMatches(post, messages)) {
            verifiedPublishers.set(post, publisherId);
            pending.delete(post);
          }
        }
        if (!pending.size) break;
      } catch {
        // A failed read cannot establish absence or authorize a remote change.
      }
    }
  }

  for (const [accountIndex, accountId] of accountIds.entries()) {
    const senderPosts = nativePosts.filter(
      (post) => (post.sourceId ?? '') === accountId,
    );
    const positiveContext: ReschedulerAccountContext = {
      credentials: readerCredentials,
      scheduledIds: new Set(),
      error: 'Original sender queue not read; positive confirmation only',
      confirmationOnlyScheduledMessages: confirmation,
    };
    if (
      allowAlternatePublisher && confirmation && readerId !== accountId &&
      senderPosts.every((post) => verifiedPublishers.has(post))
    ) {
      accountContexts.set(accountId, positiveContext);
      continue;
    }
    try {
      input.onProgress?.(
        {
          stage: 'LOADING_TELEGRAM_SCHEDULE',
          message: `Reading the complete Telegram scheduled queue for sender ${accountIndex + 1} of ${accountIds.length}.`,
        },
        0,
        input.total,
      );
      const account = await readAccount(accountId);
      const credentials = deps.access.accountCredentials(account);
      const remoteScheduled = await readQueue(credentials);
      if (accountId) queuesBySource.set(accountId, remoteScheduled);
      const scheduledIds = new Set(
        remoteScheduled.map((message) => message.id),
      );
      input.onProgress?.(
        {
          stage: 'LOADING_TELEGRAM_SCHEDULE',
          message: `Read sender ${accountIndex + 1} of ${accountIds.length}: ${scheduledIds.size} messages are scheduled in Telegram.`,
        },
        0,
        input.total,
      );
      accountContexts.set(accountId, {
        credentials,
        scheduledIds,
        scheduledMessages: remoteScheduled,
        confirmationOnlyScheduledMessages: confirmation,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      // Another account can inspect published channel history, but it cannot
      // prove absence in the original sender's account-scoped scheduled queue.
      accountContexts.set(accountId, {
        credentials: readerCredentials,
        scheduledIds: new Set(),
        error: message,
        ...(confirmation
          ? {
              confirmationOnlyScheduledMessages: confirmation,
            }
          : {}),
      });
      input.onProgress?.(
        {
          stage: 'LOADING_TELEGRAM_SCHEDULE',
          message: `Could not read Telegram's scheduled queue for sender ${accountIndex + 1} of ${accountIds.length}: ${message}`,
        },
        0,
        input.total,
      );
    }
  }

  return { accountContexts, accountIds, remoteScheduledCount, verifiedPublishers, publisherQueues, queuesBySource };
}

export async function loadTelegramPublishedHistory(
  deps: RemoteDependencies,
  input: {
    channelReference: ReturnType<
      TelegramChannelAccessService['mtprotoChannelReference']
    >;
    overduePosts: RemotePost[];
    accountContexts: Map<string, ReschedulerAccountContext>;
    now: Date;
    total: number;
    onProgress?: ProgressHandler;
  },
) {
  const publishedByAccount = new Map<
    string,
    Awaited<ReturnType<TelegramMtprotoClient['getManagedPostMessages']>>
  >();
  const publishedHistoryErrors = new Map<string, string>();
  if (!input.overduePosts.length)
    return { publishedByAccount, publishedHistoryErrors };

  const earliestDue = input.overduePosts
    .map((post) => post.createdAt ?? post.scheduledAt)
    .filter((value): value is Date => value instanceof Date)
    .sort((left, right) => left.getTime() - right.getTime())[0];
  const overdueAccountIds = [
    ...new Set(input.overduePosts.map((post) => post.sourceId ?? '')),
  ];
  input.onProgress?.(
    {
      stage: 'RECONCILING_TELEGRAM',
      message: `Checking published history for ${input.overduePosts.length} overdue or missing scheduled posts.`,
    },
    0,
    input.total,
  );

  // Queue ownership stays account-specific. Published channel history may be
  // shared when unavailable senders fall back to the same connected reader.
  // This cache lives only for this explicit reconciliation operation.
  const historyByReader = new Map<
    string,
    ReturnType<TelegramMtprotoClient['getManagedPostMessages']>
  >();
  for (const [accountIndex, accountId] of overdueAccountIds.entries()) {
    const context = input.accountContexts.get(accountId);
    if (!context?.credentials) {
      if (context?.error) publishedHistoryErrors.set(accountId, context.error);
      continue;
    }
    try {
      const readerKey = context.credentials.session;
      let history = historyByReader.get(readerKey);
      if (!history) {
        history = deps.mtprotoClient.getManagedPostMessages({
          ...context.credentials,
          channel: input.channelReference,
          // Scheduled message IDs use an account queue namespace. They cannot
          // be used as published IDs, and the queue snapshot is already loaded.
          publishedMessageIds: [],
          scheduledMessageIds: [],
          ...(earliestDue
            ? {
                recentPublishedFrom: new Date(
                  earliestDue.getTime() - 6 * 60 * 60_000,
                ),
                recentPublishedUntil: input.now,
              }
            : {}),
        });
        historyByReader.set(readerKey, history);
      }
      const remotePublished = await history;
      publishedByAccount.set(accountId, remotePublished);
      input.onProgress?.(
        {
          stage: 'RECONCILING_TELEGRAM',
          message: `Checked published history for sender ${accountIndex + 1} of ${overdueAccountIds.length} (${remotePublished.published.length} exact messages and ${remotePublished.recentPublished.length} recent messages).`,
        },
        0,
        input.total,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      publishedHistoryErrors.set(accountId, message);
      input.onProgress?.(
        {
          stage: 'RECONCILING_TELEGRAM',
          message: `Could not verify published history for sender ${accountIndex + 1} of ${overdueAccountIds.length}: ${message}`,
        },
        0,
        input.total,
      );
    }
  }

  return { publishedByAccount, publishedHistoryErrors };
}

/** An explicit new future time can replace an overdue entry still present in Telegram. */
export async function verifyOverdueNativeReplacement(
  deps: RemoteDependencies,
  post: TelegramManagedPost,
  channelReference: Parameters<typeof loadTelegramScheduledQueues>[1]['channelReference'],
) {
  if (recoveryAuthorization.getStore())
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'Overdue native replacement requires the deployed Telegram runtime');
  const { accountContexts, verifiedPublishers, publisherQueues } =
    await loadTelegramScheduledQueues(deps, {
      workspaceId: post.workspaceId, channelId: post.telegramChannelId,
      channelReference, posts: [post], total: 1, verifyPastScheduledIdentity: true,
    });
  const sourceId = verifiedPublishers.get(post);
  if (!sourceId)
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'No eligible publisher can verify every overdue Telegram scheduled ID at its original time');
  const matchingContent = nativePostContentMatch(normalizeManagedPostMarkup(post.text ?? ''));
  if (publisherQueues.some((queue) => queue.some((message) =>
    !post.telegramScheduledMessageIds.includes(message.id) && matchingContent(message),
  )))
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'A separate scheduled post matches the overdue content; reconcile its identity first');
  const { publishedByAccount } = await loadTelegramPublishedHistory(deps, {
    channelReference, overduePosts: [post], accountContexts, now: new Date(), total: 1,
  });
  const history = publishedByAccount.get(post.sourceId ?? '');
  if (!history?.recentPublishedComplete || history.recentPublished.some(matchingContent))
    throw telegramPostsBadRequest('TELEGRAM_POST_NOT_SCHEDULED', 'Could not exclude a prior Telegram publication for the overdue post');
  return sourceId;
}

/** Reuses the post delivery claim; expired reschedule preparation cannot send. */
export const rescheduleContext = new AsyncLocalStorage<{
  owner: string;
  adPlacementOwner?: import("./telegram-managed-post-rescheduler-repair").AdPlacementRescheduleOwner;
  signal: AbortSignal;
  scheduledAt?: Date;
  confirmedMissingScheduleFor?: string;
  replacementFor?: string;
  verifiedReplacementSourceId?: string;
  ordinaryReplacement?: boolean;
  verifiedOverdueReplacement?: boolean;
  assertOperationActive?: () => Promise<void>;
}>();
export async function assertRescheduleActive(
  prisma: PrismaService,
  postId: string,
) {
  const context = rescheduleContext.getStore();
  if (!context) return;
  context.signal.throwIfAborted();
  await context.assertOperationActive?.();
  if (context.scheduledAt && context.scheduledAt.getTime() <= Date.now())
    throw new Error(
      'Native reschedule time has elapsed; refresh before retrying',
    );
  const owned = await prisma.telegramManagedPost.count({
    where: {
      id: postId,
      status: 'SCHEDULED',
      deliveryClaimOwner: context.owner,
      deliveryClaimExpiresAt: { gt: new Date() },
    },
  });
  context.signal.throwIfAborted();
  if (context.scheduledAt && context.scheduledAt.getTime() <= Date.now())
    throw new Error(
      'Native reschedule time has elapsed; refresh before retrying',
    );
  if (owned !== 1)
    throw new Error(
      'Rescheduling ownership expired; inspect Telegram before retrying',
    );
}
