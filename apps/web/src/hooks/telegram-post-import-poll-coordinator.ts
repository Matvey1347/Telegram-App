import type {
  TelegramSystemBotPostDraft,
  TelegramSystemBotPostImportMode,
  TelegramSystemBotPostImportResult,
  TelegramSystemBotPostImportStatus,
} from "@telegram-system/shared";
import { telegramSystemBotApi } from "@/lib/api";

type PollSubscriber = {
  wake: () => void;
  terminal: (
    workflowId: string,
    status: TelegramSystemBotPostImportStatus,
  ) => void;
};
export type PostImportFlowErrorCopy = {
  active?: string;
  read?: string;
  start?: string;
  cancel?: string;
  preview?: string;
};

const readsInFlight = new Map<
  string,
  Promise<TelegramSystemBotPostImportResult>
>();
const pollLeases = new Map<
  string,
  { owner: symbol; subscribers: Map<symbol, PollSubscriber> }
>();

export type ImportedValue<M extends TelegramSystemBotPostImportMode> =
  M extends "single"
    ? TelegramSystemBotPostDraft
    : TelegramSystemBotPostDraft[];

export function postImportStorageKey(
  workspaceId: string,
  mode: TelegramSystemBotPostImportMode,
  /** Set for an import that must never reach, or be replaced by, another owner's. */
  owner?: string,
) {
  const shared = `telegram-system-bot-post-import:${workspaceId}:${mode}`;
  return owner ? `${shared}:${owner}` : shared;
}

const starts = new Map<string | symbol, number>();

/**
 * Counts a start, or the giving up of one, for its owner only. The returned check says whether it is still the last
 * for that owner; what other owners do does not change it, and it holds after the window that asked was closed.
 */
export function nextPostImportStart(owner: string | symbol) {
  const start = (starts.get(owner) ?? 0) + 1;
  starts.set(owner, start);
  return () => starts.get(owner) === start;
}

const storedListeners = new Map<string, Set<() => void>>();

/** Tells the windows that show `key` that an import was stored for it by a window that is not on the screen. */
export function announceStoredPostImport(key: string) {
  for (const listener of storedListeners.get(key) ?? []) listener();
}

export function onStoredPostImport(key: string, listener: () => void) {
  const listeners = storedListeners.get(key) ?? new Set<() => void>();
  storedListeners.set(key, listeners.add(listener));
  return () => {
    listeners.delete(listener);
    if (!listeners.size) storedListeners.delete(key);
  };
}

/** Forgets the own imports of `owner` and of its parts ("owner:part"), stored or only being started. */
export function forgetOwnPostImports(
  workspaceId: string,
  mode: TelegramSystemBotPostImportMode,
  owner: string,
) {
  const own = postImportStorageKey(workspaceId, mode, owner);
  const isOwn = (key: string) => key === own || key.startsWith(`${own}:`);
  for (const key of starts.keys())
    if (typeof key === "string" && isOwn(key)) nextPostImportStart(key);
  for (const key of Object.keys(window.localStorage)) {
    if (!isOwn(key)) continue;
    const value = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    if (value && !key.endsWith(":owner"))
      void telegramSystemBotApi.cancelPostImport(value).catch(() => undefined);
  }
}

export function importedValue<M extends TelegramSystemBotPostImportMode>(
  mode: M,
  drafts: TelegramSystemBotPostDraft[],
): ImportedValue<M> {
  if (mode === "single") {
    if (drafts.length !== 1)
      throw new Error("Expected exactly one imported post");
    return drafts[0] as ImportedValue<M>;
  }
  return drafts as ImportedValue<M>;
}

export async function readPostImportOnce(workflowId: string) {
  const pending = readsInFlight.get(workflowId);
  if (pending) return pending;
  const request = telegramSystemBotApi.readPostImport(workflowId);
  readsInFlight.set(workflowId, request);
  try {
    return await request;
  } finally {
    readsInFlight.delete(workflowId);
  }
}

export function subscribeToPollLease(
  key: string,
  id: symbol,
  subscriber: PollSubscriber,
) {
  const lease = pollLeases.get(key) ?? {
    owner: id,
    subscribers: new Map<symbol, PollSubscriber>(),
  };
  lease.subscribers.set(id, subscriber);
  pollLeases.set(key, lease);
  return {
    ownsLease: lease.owner === id,
    release: () => {
      lease.subscribers.delete(id);
      if (lease.owner !== id) return;
      const next = lease.subscribers.entries().next().value as
        | [symbol, PollSubscriber]
        | undefined;
      if (!next) {
        pollLeases.delete(key);
        return;
      }
      lease.owner = next[0];
      next[1].wake();
    },
  };
}

export function publishPollTerminal(
  key: string | undefined,
  source: symbol,
  workflowId: string,
  status: TelegramSystemBotPostImportStatus,
) {
  if (!key) return;
  for (const [id, subscriber] of pollLeases.get(key)?.subscribers ?? []) {
    if (id !== source) subscriber.terminal(workflowId, status);
  }
}
