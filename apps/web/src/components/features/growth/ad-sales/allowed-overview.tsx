import type { DealOverviewProps } from "./ad-sales-deal-overview";
import type { DealAccess } from "./v2/use-deal-access";

/** Without a right its action is not offered at all: the server refuses it anyway. */
export const allowedOverview = (overview: DealOverviewProps, { pay, remove }: DealAccess): DealOverviewProps => ({ ...overview,
  ...(!pay && { onCreatePayment: undefined, onPayLeads: undefined, onChangeCurrency: undefined, onDeletePayment: undefined,
    kindSwitch: <fieldset className="contents" disabled>{overview.kindSwitch}</fieldset> }),
  ...(!remove && { onDeleteSale: undefined }) });
