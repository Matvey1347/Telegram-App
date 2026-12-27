"use client";
import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiWorkspaceConfigurationPatch } from "@telegram-system/shared";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { Button, Card, FormField } from "@/components/ui/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { aiApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { useAiText } from "./ai-copy";
import { aiMoney } from "./ai-format";

const AMOUNT = /^(0|[1-9]\d{0,6})(\.\d{1,12})?$/;

/** The only AI money limit of the workspace. */
export function AiMonthlyLimit({
  workspaceId,
  reached = false,
  inModal = false,
}: {
  workspaceId: string;
  reached?: boolean;
  inModal?: boolean;
}) {
  const t = useAiText();
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const query = useQuery({
    queryKey: aiKeys.configuration(workspaceId),
    queryFn: () => aiApi.configuration(workspaceId),
    enabled: !!workspaceId,
    ...aiQueryPolicy,
  });
  const save = useMutation({
    mutationFn: (body: AiWorkspaceConfigurationPatch) =>
      aiApi.updateWorkspace(workspaceId, body),
    onSuccess: (data) => {
      client.setQueryData(aiKeys.configuration(workspaceId), data);
      setDraft(null);
      void client.invalidateQueries({
        queryKey: aiKeys.usageRoot(workspaceId),
      });
    },
  });
  const Container = inModal ? Fragment : Card;
  if (query.isError)
    return (
      <Container>
        <p role="alert">
          {t("The limit could not be loaded.")}{" "}
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t("Retry")}
          </Button>
        </p>
      </Container>
    );
  if (!query.data) return inModal ? <p role="status">{t("Loading…")}</p> : null;
  const { settings, canConfigure } = query.data;
  const saved =
    settings.monthlyBudget === null
      ? ""
      : aiMoney(settings.monthlyBudget).slice(1);
  const value = draft ?? saved;
  const amount = value.trim().replace(",", ".");
  const valid = AMOUNT.test(amount);
  const off = canConfigure && !settings.enabled;
  const Field = inModal ? StepField : FormField;
  return (
    <Container>
      {canConfigure ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid)
              save.mutate({
                monthlyBudget: amount,
                ...(settings.enabled ? {} : { enabled: true }),
              });
          }}
        >
          <div className="min-w-0 flex-1 sm:max-w-60">
            <Field label={t("Monthly limit")}>
              <CurrencyAmountInput
                currency="$"
                aria-label={t("Monthly limit")}
                inputMode="decimal"
                value={value}
                disabled={save.isPending}
                onChange={(event) => {
                  save.reset();
                  setDraft(event.target.value);
                }}
              />
            </Field>
          </div>
          <Button
            type="submit"
            className={inModal ? "mb-2" : undefined}
            disabled={save.isPending || !valid || (amount === saved && !off)}
          >
            {t(save.isPending ? "Saving…" : "Save")}
          </Button>
        </form>
      ) : (
        <p className="text-sm">
          {t("Monthly limit")}:{" "}
          <span className="font-semibold tabular-nums">
            {saved ? `$${saved}` : t("Not set")}
          </span>
        </p>
      )}
      <div className="mt-2 space-y-1 text-xs text-neutral-400">
        {draft !== null && draft.trim() && !valid ? (
          <p role="alert" className="text-rose-300">
            {t("Enter an amount in dollars, for example 100.")}
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" className="text-rose-300">
            {t("The limit was not saved. Try again.")}
          </p>
        ) : save.isSuccess ? (
          <p role="status" className="text-emerald-300">
            {t("Saved.")}
          </p>
        ) : null}
        {off ? <p>{t("AI is off. Saving the limit turns it on.")}</p> : null}
        {reached ? (
          <p role="status" className="text-sm text-amber-200">
            {t(
              "The limit is reached: new generation is stopped, ready posts are still published.",
            )}
          </p>
        ) : null}
        <p>
          {t(
            "The finance bot and the ChatGPT subscription do not count toward the limit.",
          )}
        </p>
      </div>
    </Container>
  );
}
