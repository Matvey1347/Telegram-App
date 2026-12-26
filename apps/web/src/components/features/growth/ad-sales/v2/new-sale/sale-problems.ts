import { isExternalAdSaleClientContact } from "@telegram-system/shared";
import type { TranslationKey } from "@/i18n/catalog";
import { isValidZonedDateTimeInput, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { promoContainsInviteToken } from "../../../ad-campaigns/promo-invite-template";
import { creativeProblem } from "../../ad-sale-client-link";
import { isAdSaleClientName } from "../../ad-sale-client-name";
import { isValidTelegramUsernameInput } from "../../../crm/crm-client-field";
import { isTimeUnanswered } from "../../ad-sale-placement-time";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { unknownAccountText } from "../../deal-expected-account";
import { openPostLink } from "./post-link";
import type { NewSale } from "./shared";

export type SaleStepId = "who" | "lead" | "owner" | "where" | "when" | "price" | "post";

/** Nobody has chosen this time yet, or it is not a time at all. */
export const isTimeWrong = (item: SalePlacementDraft) => isTimeUnanswered(item) || !isValidZonedDateTimeInput(item.date, item.time);

/** The price of this placement is why the sale has no right total. */
export const isPriceWrong = (sale: NewSale, item: SalePlacementDraft) => sale.networkPricing.mode === "per-placement" &&
  ["newSale.problem.amount", "newSale.problem.split"].includes(saleProblem(sale, "price") ?? "") && !(toNumber(item.agreedPrice) > 0);

/** The controller's own `canSubmit` rules, split by question, so each one is explained where it is answered. */
export function saleProblem(sale: NewSale, step: SaleStepId): TranslationKey | null {
  const contact = sale.advertiserContact.trim();
  const { quotePreview, networkPricing } = sale;
  switch (step) {
    case "who":
      if (sale.selectedAdvertiserId) return null;
      if (sale.externalSale) return isExternalAdSaleClientContact(contact) ? null : "newSale.problem.contact";
      return !contact || isValidTelegramUsernameInput(contact) || isAdSaleClientName(contact) || isExternalAdSaleClientContact(contact) ? null : "newSale.problem.username";
    case "lead":
      // The number is never read in a currency it was not given in; an older draft does not say which one that was.
      if (sale.leadPricing.price.trim() && !sale.leadPricing.currency) return "newSale.problem.leadCurrencyUnknown";
      if (sale.leadPricing.price.trim() && sale.leadPricing.currency !== sale.paymentCurrency) return "newSale.problem.leadCurrency";
      return sale.leadPricingInvalid ? "newSale.problem.lead" : null;
    case "owner": return sale.externalChannelOwner.trim() ? null : "newSale.problem.owner";
    case "where": return sale.effectiveChannelIds.length ? null : "newSale.problem.channels";
    case "when":
      if (!sale.placementDates.some(Boolean)) return "newSale.problem.day";
      return sale.placements.every(item => isValidZonedDateTimeInput(item.date, item.time)) ? null : "newSale.problem.time";
    case "price":
      if (sale.financeSkipped) return null;
      if (!sale.externalSale) {
        if (quotePreview.limitExceeded) return "newSale.problem.tooMany";
        if (quotePreview.errors.length) return "newSale.problem.quote";
        if (!quotePreview.hasResolvedQuote) return "newSale.quoting";
      }
      if (sale.externalSale && !/^\d+(?:[.,]\d{1,2})?$/.test(sale.externalAmount.trim())) return "newSale.problem.amount";
      if (!(sale.paymentAmount > 0) || (!sale.externalSale && networkPricing.priceMissing)) return "newSale.problem.amount";
      if (networkPricing.allocation && !sale.externalSale && Math.round(sale.paymentAmount * 100) !== Math.round(networkPricing.allocation.totalAmount * 100))
        return "newSale.problem.split";
      // The money of a sale paid later has not come: no account is needed and there is no time of payment.
      if (sale.paymentLater) return sale.unknownAccount ? unknownAccountText(sale.unknownAccount) : null;
      if (!sale.accountId) return "newSale.problem.account";
      return isValidZonedDateTimeInput(sale.paymentDate, sale.paymentTime) ? null : "newSale.problem.paidAt";
    case "post":
      // The post still has the previous link of the client: it must not go out unnoticed instead of the asked one.
      if (sale.leads && sale.postMode !== "none" && sale.placements.some(item => item.managedPostDraft && openPostLink(item.managedPostDraft))) return "newSale.problem.linkOpen";
      return creativeProblem(sale) ?? (sale.postMode !== "none" && sale.placements.some(item => item.managedPostDraft &&
        promoContainsInviteToken(item.managedPostDraft) && !item.inviteLinkUrl?.trim()) ? "newSale.problem.link" : null);
  }
}
