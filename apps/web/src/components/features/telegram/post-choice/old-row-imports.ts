import axios from "axios";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { readPostImportOnce } from "@/hooks/telegram-post-import-poll-coordinator";
import { telegramSystemBotApi } from "@/lib/api";

/** The rows of a window used to wait by themselves, each under "<import of the window>:<row>". */
const oldRowKeys = (base: string) => Object.keys(localStorage).filter(key => key.startsWith(`${base}:`) && !/:(?:owner|row)$/.test(key));

const forget = (key: string) => { localStorage.removeItem(key); localStorage.removeItem(`${key}:owner`); };

/** The row, or any of them without it, got another answer: its post must not come over that, also when it is being read. */
export function dropOldRowImports(base: string, row?: string) {
  for (const key of oldRowKeys(base)) {
    if (row !== undefined && key !== `${base}:${row}`) continue;
    const workflowId = localStorage.getItem(key);
    forget(key);
    if (workflowId) void telegramSystemBotApi.cancelPostImport(workflowId).catch(() => undefined);
  }
}

/**
 * Finishes the waits that rows began before the window had one bot: a post that has come goes to its row, and the one
 * still on its way (the bot waits for one at a time) becomes the wait of the window. What could not be read stays for
 * the next opening.
 */
export async function settleOldRowImports({ base, scope, isCurrent, onPost, onWaiting }: {
  base: string; scope: string; isCurrent: () => boolean;
  onPost: (row: string, draft: TelegramSystemBotPostDraft) => void; onWaiting: (row: string) => void;
}) {
  for (const key of oldRowKeys(base)) {
    const row = key.slice(base.length + 1), workflowId = localStorage.getItem(key);
    // Dropped while an earlier one was being read.
    if (!workflowId) continue;
    try {
      const result = await readPostImportOnce(workflowId);
      if (!isCurrent()) return;
      if (localStorage.getItem(key) !== workflowId) continue;
      if (result.status === "ACTIVE") {
        if (localStorage.getItem(base)) continue;
        localStorage.setItem(base, workflowId);
        localStorage.setItem(`${base}:owner`, scope);
        localStorage.setItem(`${base}:row`, row);
        onWaiting(row);
      } else if (result.ready && result.drafts[0]) onPost(row, result.drafts[0]);
      forget(key);
    } catch (error) {
      if (!isCurrent()) return;
      if (axios.isAxiosError(error) && error.response?.status === 404) forget(key);
    }
  }
}

export const hasOldRowImports = (base: string) => oldRowKeys(base).length > 0;
