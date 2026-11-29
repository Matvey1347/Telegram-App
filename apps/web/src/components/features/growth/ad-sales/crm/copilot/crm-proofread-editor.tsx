"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmCopilotProofreadInput } from "@telegram-system/shared";
import { Button, Select, Textarea } from "@/components/ui/primitives";
import { crmCopilotApi } from "@/lib/features/growth/crm-copilot-api";
import { aiKeys } from "@/lib/features/operations/ai-query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function CrmProofreadEditor({ conversationId, workspaceId, source, onApply }: {
  conversationId: string;
  workspaceId: string;
  source: string;
  onApply: (result: string) => boolean;
}) {
  const locale = useOptionalI18n()?.locale;
  const [language, setLanguage] = useState<CrmCopilotProofreadInput["language"]>(locale === "en" ? "en" : "ru");
  const [result, setResult] = useState<string>();
  const [stale, setStale] = useState(false);
  const queryClient = useQueryClient();
  const proofread = useMutation({
    mutationKey: ["telegram-crm", "copilot-proofread", workspaceId, conversationId],
    mutationFn: (input: CrmCopilotProofreadInput) => crmCopilotApi.proofread(conversationId, input),
    onSuccess: ({ text }) => setResult(text),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: aiKeys.analytics(workspaceId), refetchType: "active" }),
    retry: false,
  });
  const run = () => {
    const previous = queryClient.getMutationCache().findAll({
      mutationKey: ["telegram-crm", "copilot-proofread", workspaceId, conversationId],
      exact: true,
    });
    if (previous.some((mutation) => mutation.state.status === "pending")) return;
    const input = previous.map((mutation) => mutation.state.variables as CrmCopilotProofreadInput)
      .findLast((input) => input.text === source && input.language === language);
    proofread.mutate(input ?? { text: source, language, operationId: `${new Date().toISOString().slice(0, 10)}:${crypto.randomUUID()}` });
  };
  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950/60 p-3">
      <label className="block space-y-1 text-sm">
        <span>{locale === "en" ? "Correction language" : "Язык исправления"}</span>
        <Select value={language} disabled={proofread.isPending} onChange={(event) => {
          setLanguage(event.target.value as CrmCopilotProofreadInput["language"]);
          setResult(undefined);
          proofread.reset();
        }}>
          <option value="ru">Русский</option>
          <option value="uk">Українська</option>
          <option value="en">English</option>
        </Select>
      </label>
      <Textarea aria-label={locale === "en" ? "Corrected message" : "Текст сообщения"} rows={5} value={result ?? source}
        readOnly={result === undefined} maxLength={4096} onChange={(event) => setResult(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        {result === undefined ? <Button disabled={proofread.isPending} onClick={run}>
          {proofread.isPending ? (locale === "en" ? "Correcting…" : "Исправляю…") : proofread.isError
            ? (locale === "en" ? "Check request" : "Проверить запрос")
            : (locale === "en" ? "Correct text" : "Исправить текст")}
        </Button> : <Button disabled={!result.trim()} onClick={() => setStale(!onApply(result))}>
          {locale === "en" ? "Replace draft" : "Заменить черновик"}
        </Button>}
      </div>
      {proofread.isError && <p role="alert" className="text-sm text-amber-300">{locale === "en" ? "Correction is unavailable. Check the request before trying again." : "Исправленный текст недоступен. Проверьте запрос перед повтором."}</p>}
      {stale && <p role="alert" className="text-sm text-amber-300">{locale === "en" ? "The composer draft changed. Reopen the editor to correct it." : "Черновик изменился. Откройте редактор заново."}</p>}
    </div>
  );
}
