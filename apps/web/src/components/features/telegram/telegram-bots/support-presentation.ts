"use client";

import { createContext, useContext } from "react";
import type { SupportProduct } from "@telegram-system/shared";

export const supportCopyEn = {
  open: "Open", closed: "Closed", allApplications: "All applications", application: "Application",
  tickets: "Support tickets", loading: "Loading tickets…", loadError: "Could not load support tickets.",
  noOpen: "No open tickets.", noClosed: "No closed tickets.", needsReply: "Needs reply", more: "More tickets",
  select: "Select a ticket to view the conversation.",
  support: "Support", sending: "Sending…", sent: "Sent", sendFailed: "Send failed",
  deleted: "Message deleted", earlier: "Earlier Telegram message",
  automatic: "Automatic reply", archived: "Automatic reply · archived", unconfirmed: "Delivery unconfirmed",
  back: "Back to tickets", close: "Close ticket", reopen: "Reopen ticket",
  lastMessage: "Last message from user", reopenError: "Could not reopen this ticket.", closeError: "Could not close this ticket.",
  replyError: "Could not confirm the reply. Retry to check the same send.",
  replyRejected: "Telegram rejected the reply. Edit the draft before sending again.",
  replyingTo: "Replying to", cancelReply: "Cancel reply",
  deleteTitle: "Delete message?", editTitle: "Edit message", cancel: "Cancel", deleteMessage: "Delete message",
  save: "Save changes", deleteHint: "The message will be deleted from the Telegram conversation.",
  editLabel: "Edit message text", changeError: "Telegram did not confirm the change. Try again.",
};

export type SupportCopy = typeof supportCopyEn;

export const supportNames: Record<SupportProduct, string> = {
  NEXELOQ: "Nexeloq",
  GROSHLY: "Groshly",
};

export type SupportPresentation = { copy: SupportCopy; icons: Record<SupportProduct, string> };

/** How the inbox speaks and looks. The default is the classic design; v2 provides its own. */
export const SupportPresentationContext = createContext<SupportPresentation>({
  copy: supportCopyEn,
  icons: { NEXELOQ: "/brand/nexeloq-pwa-192.png", GROSHLY: "/brand/groshly-icon.png" },
});

export const useSupportPresentation = () => useContext(SupportPresentationContext);

export function supportProductIcon(product: SupportProduct, icons: SupportPresentation["icons"]) {
  return { type: "image" as const, id: product, url: icons[product], name: supportNames[product] };
}
