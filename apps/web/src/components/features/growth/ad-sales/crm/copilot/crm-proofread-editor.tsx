"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmCopilotProofreadInput } from "@telegram-system/shared";
import { Button, Textarea } from "@/components/ui/primitives";
import { crmCopilotApi } from "@/lib/features/growth/crm-copilot-api";
import { aiKeys } from "@/lib/features/operations/ai-query-keys";
import { useUiText } from "@/i18n/ui-text";

export function CrmProofreadEditor({ conversationId, workspaceId, source, onApply }: {
  conversationId: string;
  workspaceId: string;
  source: string;
  onApply: (result: string) => boolean;
}) {
  const tx = useUiText();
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
      .findLast((input) => input.text === source && input.language === "AUTO");
    proofread.mutate(input ?? { text: source, language: "AUTO", operationId: `${new Date().toISOString().slice(0, 10)}:${crypto.randomUUID()}` });
  };
  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950/60 p-3">
      <Textarea aria-label={tx("Corrected message")} rows={5} value={result ?? source}
        readOnly={result === undefined} maxLength={4096} onChange={(event) => setResult(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        {result === undefined ? <Button disabled={proofread.isPending} onClick={run}>
          {proofread.isPending ? (tx("Correcting…")) : proofread.isError
            ? (tx("Check request"))
            : (tx("Correct text"))}
        </Button> : <Button disabled={!result.trim()} onClick={() => setStale(!onApply(result))}>
          {tx("Replace draft")}
        </Button>}
      </div>
      {proofread.isError && <p role="alert" className="text-sm text-amber-300">{tx("Correction is unavailable. Check the request before trying again.")}</p>}
      {stale && <p role="alert" className="text-sm text-amber-300">{tx("The composer draft changed. Reopen the editor to correct it.")}</p>}
    </div>
  );
}
