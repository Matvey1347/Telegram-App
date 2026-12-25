import axios from "axios";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { readPostImportOnce } from "@/hooks/telegram-post-import-poll-coordinator";

/** The rows of a window used to wait by themselves, each under "<import of the window>:<row>". */
const oldRowKeys = (base: string) => Object.keys(localStorage).filter(key => key.startsWith(`${base}:`) && !/:(?:owner|row)$/.test(key));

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
    const forget = () => { localStorage.removeItem(key); localStorage.removeItem(`${key}:owner`); };
    if (!workflowId) { forget(); continue; }
    try {
      const result = await readPostImportOnce(workflowId);
      if (!isCurrent()) return;
      if (result.status === "ACTIVE") {
        if (localStorage.getItem(base)) continue;
        localStorage.setItem(base, workflowId);
        localStorage.setItem(`${base}:owner`, scope);
        localStorage.setItem(`${base}:row`, row);
        onWaiting(row);
      } else if (result.ready && result.drafts[0]) onPost(row, result.drafts[0]);
      forget();
    } catch (error) {
      if (!isCurrent()) return;
      if (axios.isAxiosError(error) && error.response?.status === 404) forget();
    }
  }
}

export const hasOldRowImports = (base: string) => oldRowKeys(base).length > 0;
