"use client";

import { useId, useRef, useState } from "react";
import type {
  DashboardChannelBreakEven as Channel,
  DashboardRequestPrice,
} from "@telegram-system/shared";
import { CurrencyAmount } from "@/components/ui/currency-amount";
import { Card, Input } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

import {
  DashboardBreakEvenTable,
  type BreakEvenSort,
} from "./dashboard-break-even-table";

export function DashboardChannelBreakEven({
  channels,
  currency,
  savedPrice,
  canEditPrice,
  onSavePrice,
}: {
  channels?: Channel[];
  currency?: string;
  savedPrice?: DashboardRequestPrice | null;
  canEditPrice?: boolean;
  onSavePrice?: (
    price: DashboardRequestPrice,
  ) => Promise<DashboardRequestPrice>;
}) {
  const headingId = useId();
  const inputId = useId();
  const ru = useOptionalI18n()?.locale === "ru";
  const t = (en: string, russian: string) => (ru ? russian : en);
  const [draft, setDraft] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    "saving" | "saved" | "error" | null
  >(null);
  const saving = useRef(false);
  const [sort, setSort] = useState<BreakEvenSort | null>(null);
  if (!channels || !currency) return null;

  const savedAmount =
    savedPrice?.currency === currency ? savedPrice.amount : null;
  const input = draft ?? (savedAmount == null ? "" : String(savedAmount));
  const parsedPrice = Number(input.replace(",", "."));
  const validPrice =
    /^\d+(?:[.,]\d{0,6})?$/.test(input) && parsedPrice <= 999_999_999;
  const price = validPrice ? parsedPrice : null;
  const savePrice = async () => {
    if (
      !onSavePrice ||
      canEditPrice !== true ||
      price == null ||
      price === savedAmount ||
      saving.current
    )
      return;
    saving.current = true;
    setSaveStatus("saving");
    try {
      await onSavePrice({ amount: price, currency });
      setSaveStatus("saved");
    } catch {
      setSaveStatus("error");
    } finally {
      saving.current = false;
    }
  };

  const rows = channels.map((channel) => {
    const replacementCount =
      channel.subscriberLoss == null
        ? null
        : Math.max(
            0,
            channel.subscriberLoss - (channel.mutualPromotionArrivals ?? 0),
          );
    const cost =
      price == null || replacementCount == null
        ? null
        : price * replacementCount;
    const estimatedCost = cost != null && Number.isFinite(cost) ? cost : null;
    return {
      ...channel,
      replacementCount,
      cost: estimatedCost,
      delta: estimatedCost == null ? null : channel.adRevenue - estimatedCost,
    };
  });
  const measured = rows.filter(
    ({ replacementCount }) => replacementCount != null,
  ).length;
  const incomplete = measured !== rows.length;
  const total =
    price != null &&
    measured > 0 &&
    rows.every(
      ({ replacementCount, cost }) => replacementCount == null || cost != null,
    )
      ? rows.reduce((sum, row) => sum + (row.cost ?? 0), 0)
      : null;
  const target = total != null && Number.isFinite(total) ? total : null;
  const revenue = rows.reduce((sum, row) => sum + row.adRevenue, 0);
  const comparableRevenue = rows.reduce(
    (sum, row) => sum + (row.cost == null ? 0 : row.adRevenue),
    0,
  );
  const shortfall =
    target == null ? null : Math.max(0, target - comparableRevenue);
  const estimated = rows.some(
    ({ subscriberChange, mutualPromotionCoverage }) =>
      subscriberChange?.partial || mutualPromotionCoverage === "partial",
  );
  const money = (amount: number | null) => (
    <CurrencyAmount
      displayOnly
      amount={amount}
      currency={currency}
      fallbackCurrency={currency}
      className="tabular-nums"
    />
  );

  return (
    <section aria-labelledby={headingId}>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id={headingId} className="text-lg font-semibold text-white">
              {t("Channel break-even", "Точка безубыточности каналов")}
            </h2>
            <p className="mt-1 text-sm text-neutral-400">
              {t(
                "Subscriber decline compares the channel totals at the start and end of the period. Cross-promotion arrivals include join requests and direct joins.",
                "Снижение — разница числа подписчиков канала на начало и конец периода. Приход через ВП включает заявки и вступления.",
              )}
            </p>
          </div>
          {rows.length > 0 && (
            <div className="w-full sm:w-52">
              <label
                htmlFor={inputId}
                className="mb-1 block text-sm text-neutral-300"
              >
                {t("Cost per request", "Цена заявки")} ({currency})
              </label>
              <Input
                id={inputId}
                inputMode="decimal"
                value={input}
                readOnly={canEditPrice === false || saveStatus === "saving"}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setSaveStatus(null);
                }}
                onBlur={() => void savePrice()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                aria-invalid={input !== "" && !validPrice}
                aria-describedby={
                  input && !validPrice ? inputId + "-error" : undefined
                }
              />
              {input && !validPrice && (
                <p
                  id={inputId + "-error"}
                  className="mt-1 text-xs text-rose-300"
                >
                  {t(
                    "Enter a non-negative number with up to 6 decimal places.",
                    "Введите число от нуля с точностью до 6 знаков.",
                  )}
                </p>
              )}
              {saveStatus && (
                <p role="status" className="mt-1 text-xs text-neutral-400">
                  {saveStatus === "saving"
                    ? t("Saving…", "Сохраняем…")
                    : saveStatus === "saved"
                      ? t("Saved", "Сохранено")
                      : t(
                          "Could not save. Focus the field and press Enter to retry.",
                          "Цена не сохранилась. Выберите поле и нажмите Enter, чтобы повторить.",
                        )}
                </p>
              )}
            </div>
          )}
        </div>

        {!rows.length ? (
          <p className="text-sm text-neutral-400">
            {t("There are no owned channels.", "Своих каналов пока нет.")}
          </p>
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-3" aria-live="polite">
              {(
                [
                  [t("Ad revenue", "Выручка от рекламы"), revenue],
                  [
                    incomplete
                      ? t(
                          "Cost for channels with data",
                          "Расход по каналам с данными",
                        )
                      : t("Break-even target", "Точка нуля"),
                    target,
                  ],
                  [
                    incomplete
                      ? t(
                          "Additional ad revenue needed for measured channels",
                          "Сколько допродать по каналам с данными",
                        )
                      : t(
                          "Additional ad revenue needed",
                          "Сколько рекламы нужно было допродать",
                        ),
                    shortfall,
                  ],
                ] as const
              ).map(([label, amount]) => (
                <div
                  key={label}
                  className="rounded-lg border border-neutral-800 p-3"
                >
                  <dt className="text-sm text-neutral-400">{label}</dt>
                  <dd className="mt-1 text-xl font-semibold text-white">
                    {money(amount)}
                  </dd>
                </div>
              ))}
            </dl>
            {(incomplete || estimated) && (
              <p className="text-sm text-neutral-400">
                {t(
                  "The cost estimate uses the recorded decline and available cross-promotion data. Totals include channels with two subscriber observations.",
                  "Оценка учитывает снижение числа подписчиков и доступные данные ВП. В итог входят каналы с двумя замерами подписчиков.",
                )}
              </p>
            )}
            <DashboardBreakEvenTable
              rows={rows}
              currency={currency}
              sort={sort}
              onSortChange={setSort}
            />
          </>
        )}
      </Card>
    </section>
  );
}
