"use client";
import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { Button, CustomSelect, DateInput, FormField, Modal, Input, TimeInput } from "@/components/ui/primitives";
import { Checkbox } from "@/components/ui/checkbox";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { adSaleClientLabel } from "./ad-sales-sales-tab";
import { usePayLeads } from "./use-pay-leads";
import { PayLeadsWindow } from "./v2/pay-leads-window";

type PayLeadsProps = { channels: { id: string; title: string; photoUrl?: string | null }[]; onClose: () => void };

/** «Оплатили заявки»: the new design pays the deals of one client, the classic one gives one price to any deals. */
export function PayLeadsModal(props: PayLeadsProps) {
  return useIsV2() ? <PayLeadsWindow {...props} /> : <ClassicPayLeadsModal {...props} />;
}

function ClassicPayLeadsModal({ onClose }: PayLeadsProps) {
  const { t } = useI18n();
  const tx = useUiText();
  const { form: { paidDate, paidTime, unitPrice, counts }, patch, setCount, accountId, currency, active, deals,
    summary, paidAt, drafts, submit, pending, failed, loading, disabled } = usePayLeads(onClose);
  return (
    <Modal
      open
      loading={pending}
      onClose={onClose}
      title={t("adSale.payLeads")}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            className="text-sm text-neutral-300"
            data-testid="pay-leads-total"
          >
            {summary.quantity} × {unitPrice || "0"} = {moneyLabel(summary.total, currency)}
          </span>
          <Button
            type="button"
            loading={pending}
            disabled={disabled}
            onClick={() => void submit()}
          >
            {t("adSale.recordPayment")}
          </Button>
        </div>
      }
    >
      {drafts.pendingDrafts.length ? (
        <ModalDraftPicker
          drafts={drafts.pendingDrafts}
          onContinue={drafts.continueDraft}
          onDelete={drafts.deleteDraft}
          onCreateNew={drafts.createNewDraft}
        />
      ) : (
        <>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 [&>*]:min-w-0 [&_button]:max-w-full">
            <FormField label={t("adSale.account")} required>
              <CustomSelect
                ariaLabel={t("adSale.account")}
                value={accountId}
                onChange={(next) => patch({ accountId: next })}
                placeholder={t("adSale.account")}
                options={active.map((account) => ({
                  value: account.id,
                  label: `${accountDisplayName(account)} (${currencyLabel(account.currency)})`,
                  iconUrl: account.iconPresentation?.type === "image" ? account.iconPresentation.url : undefined,
                  iconEmoji: account.iconPresentation?.type === "unicode" ? account.iconPresentation.value : undefined,
                  iconFallback: account.name,
                }))}
              />
            </FormField>
            <FormField label={`${t("adSale.pricePerLead")}${currency ? `, ${currencyLabel(currency)}` : ""}`} required>
              <CurrencyAmountInput
                currency={currency}
                inputMode="decimal"
                aria-label={t("adSale.pricePerLead")}
                value={unitPrice}
                onChange={(event) => patch({ unitPrice: event.target.value })}
              />
            </FormField>
          </div>
          <p className="mt-3 text-sm text-neutral-400">{t("adSale.paymentHint")} {t("adSale.topUpHint")}</p>
          <ul className="mt-4 space-y-2">
            {deals.map((sale) => (
              <li
                key={sale.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-950 p-3"
              >
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm text-white">
                  <Checkbox
                    checked={Boolean(counts[sale.id]?.trim())}
                    onChange={(event) => setCount(sale.id, event.target.checked ? "1" : "")}
                  />
                  <span className="min-w-0 break-words">
                    {adSaleClientLabel(sale, tx)}
                    {Number(sale.totalPaidAmount || 0) > 0 ? (
                      <span className="mt-0.5 block text-xs text-neutral-400">{t("adSale.paidBefore")}</span>
                    ) : null}
                  </span>
                </label>
                <div className="w-24 shrink-0">
                  <Input
                    inputMode="numeric"
                    aria-label={`${t("adSale.leads")}: ${adSaleClientLabel(sale, tx)}`}
                    placeholder={t("adSale.leads")}
                    value={counts[sale.id] ?? ""}
                    onChange={(event) => setCount(sale.id, event.target.value)}
                  />
                </div>
              </li>
            ))}
            {failed ? (
              <li role="alert">{t("adSale.paymentError")}</li>
            ) : loading ? (
              <li role="status">{t("common.loading")}</li>
            ) : !active.length ? (
              <li>{t("adSale.noAccount")}</li>
            ) : !deals.length ? (
              <li>{t("adSale.noLeads", { currency: currencyLabel(currency) })}</li>
            ) : null}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-3 [&>*]:min-w-0" data-testid="pay-leads-paid-at">
            <FormField label={t("adSale.paidDate")}>
              <DateInput
                aria-label={t("adSale.paidDate")}
                value={paidDate}
                onChange={(event) => patch({ paidDate: event.target.value })}
              />
            </FormField>
            <FormField label={t("adSale.paidTime")} error={paidAt ? undefined : t("adSale.paidTimeInvalid")}>
              <TimeInput
                aria-label={t("adSale.paidTime")}
                value={paidTime}
                onChange={(event) => patch({ paidTime: event.target.value })}
              />
            </FormField>
          </div>
          <p className="mt-1 text-xs text-neutral-500">{t("adSale.paidDateDefault")}</p>
        </>
      )}
    </Modal>
  );
}
