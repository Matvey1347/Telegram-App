import { telegramCrmApi } from "./telegram-crm-api";

export async function repairCrmHistory(accountIds: readonly string[], signal: AbortSignal, onProgress: (completed: number, total: number) => void) {
  // Take the target snapshot before writes can change the list's sort order.
  const targets = new Set<string>();
  for (const accountId of accountIds) {
    let page = 1;
    for (;;) {
      const result = await telegramCrmApi.listConversations({ accountId, page, pageSize: 100 }, signal);
      for (const item of result.items) targets.add(item.id);
      if (!result.pagination.hasNextPage) break;
      page++;
    }
  }

  const result = { conversations: 0, scanned: 0, imported: 0, updated: 0, failed: 0 };
  onProgress(0, targets.size);
  for (const id of targets) {
    signal.throwIfAborted();
    let before: number | undefined;
    try {
      for (;;) {
        const page = await telegramCrmApi.importHistory(id, {
          recent: true,
          ...(before === undefined ? {} : { beforeTelegramMessageId: before }),
          limit: 100,
        }, signal);
        result.scanned += page.scanned;
        result.imported += page.imported;
        result.updated += page.updated ?? 0;
        if (page.exhausted) break;
        if (page.nextBeforeTelegramMessageId === null || (before !== undefined && page.nextBeforeTelegramMessageId >= before)) {
          throw new Error("Telegram history cursor did not advance");
        }
        before = page.nextBeforeTelegramMessageId;
      }
      result.conversations++;
    } catch {
      signal.throwIfAborted();
      result.failed++;
    }
    onProgress(result.conversations + result.failed, targets.size);
  }
  return result;
}
