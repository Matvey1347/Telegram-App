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

/** Forgets the stored own imports of `owner` and of its parts ("owner:part"), so they are not restored later. */
export function forgetOwnPostImports(
  workspaceId: string,
  mode: TelegramSystemBotPostImportMode,
  owner: string,
) {
  const own = postImportStorageKey(workspaceId, mode, owner);
  for (const key of Object.keys(window.localStorage)) {
    if (key !== own && !key.startsWith(`${own}:`)) continue;
    const value = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    if (value && !/:(?:owner|row)$/.test(key))
      void telegramSystemBotApi.cancelPostImport(value).catch(() => undefined);
  }
}

/**
 * What `from` waits for is waited for by `to` from now on. What `to` waited for goes to `freed`, or is forgotten;
 * with `same` it was the wait of this very owner, and stays unless `from` has one of its own.
 */
export function moveOwnPostImports(
  workspaceId: string,
  mode: TelegramSystemBotPostImportMode,
  { from, to, freed, same }: { from: string; to: string; freed?: string; same: boolean },
) {
  if (from === to) return;
  const stored = (owner: string) => {
    const base = postImportStorageKey(workspaceId, mode, owner);
    return Object.keys(window.localStorage).filter(
      (key) => key === base || key.startsWith(`${base}:`),
    );
  };
  const move = (owner: string, next: string) => {
    const base = postImportStorageKey(workspaceId, mode, owner);
    for (const key of stored(owner)) {
      const value = window.localStorage.getItem(key) ?? "";
      window.localStorage.removeItem(key);
      window.localStorage.setItem(
        postImportStorageKey(workspaceId, mode, next) + key.slice(base.length),
        key.endsWith(":owner") ? value.replace(owner, next) : value,
      );
    }
  };
  if (freed) move(to, freed);
  else if (!same || stored(from).length)
    forgetOwnPostImports(workspaceId, mode, to);
  move(from, to);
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
