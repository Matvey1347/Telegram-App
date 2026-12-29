import { isExternalAdSaleClientContact } from "@telegram-system/shared";

/**
 * A client typed only by name. The checkout saves such a client when the name comes without a contact:
 * the same text sent as a contact would be refused (letters) or read as a phone number (digits).
 */
export function isAdSaleClientName(value: string) {
  const name = value.trim();
  return /\p{L}/u.test(name) && !/[@/]/.test(name) && !isExternalAdSaleClientContact(name);
}

/** Stored with the sale and compared later: the same in every language. */
export const DIRECT_SALE_NAME = "Direct sale";
