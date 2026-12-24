/**
 * How many of the newest dialogs to scan when looking for a channel by id or
 * for the channels an account administers. Accounts with many chats keep older
 * channels far below the first 200-300 rows, so the window must stay wide.
 */
export const TELEGRAM_DIALOG_SCAN_LIMIT = 1000;
