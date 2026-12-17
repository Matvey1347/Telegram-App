export const CRM_REMEMBERED_TAB_SCOPE = "crm";

const CRM_TAB_PATHS = {
  contacts: "/ad-sales",
  inbox: "/ad-sales/inbox",
  leads: "/ad-sales/leads",
  sales: "/ad-sales/sales",
  calendar: "/ad-sales/calendar",
} as const;

export type CrmRememberedTab = keyof typeof CRM_TAB_PATHS;
export const CRM_REMEMBERED_TABS = Object.keys(CRM_TAB_PATHS) as CrmRememberedTab[];

export function crmTabPath(tab: CrmRememberedTab) {
  return CRM_TAB_PATHS[tab];
}

/** Settings/analytics are deliberately not remembered (analytics redirects, settings is permission-gated). */
export function crmTabFromPathname(pathname: string): CrmRememberedTab | null {
  if (pathname.startsWith("/ad-sales/inbox")) return "inbox";
  if (pathname.startsWith("/ad-sales/leads")) return "leads";
  if (pathname.startsWith("/ad-sales/sales")) return "sales";
  if (pathname.startsWith("/ad-sales/calendar")) return "calendar";
  if (pathname === "/ad-sales" || pathname.startsWith("/ad-sales/contacts") || pathname.startsWith("/ad-sales/clients")) return "contacts";
  return null;
}
