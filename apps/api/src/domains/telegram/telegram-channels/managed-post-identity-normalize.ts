import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';

export function normalizedPlainText(value: string) {
  return normalizeManagedPostMarkup(value);
}

export function primaryMessageId(messageIds: string[], imageCount: number) {
  if (!messageIds.length) return null;
  if (imageCount > 1) {
    return messageIds[Math.min(imageCount - 1, messageIds.length - 1)];
  }
  return messageIds[0];
}
