/** CRM tabs removed in task 309; old bookmarks land on the deals tab. */
export const CRM_REMOVED_ROUTE_REDIRECTS = [
  { source: "/ad-sales/calendar", destination: "/ad-sales/sales", permanent: false },
  { source: "/ad-sales/analytics", destination: "/ad-sales/sales", permanent: false },
] as const;
