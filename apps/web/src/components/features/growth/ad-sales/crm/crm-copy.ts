export const crmCopy = {
  "nav.contacts": "Clients",
  "nav.deals": "Deals",
} as const;

export type CrmCopyKey = keyof typeof crmCopy;

export function crmText(key: CrmCopyKey) {
  return crmCopy[key];
}
