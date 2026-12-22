"use client";
import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AiProviderConnections,
  AiProviderConnectionView,
} from "@telegram-system/shared";
import { Button, Card, FormField, Input } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/feedback-states";
import { apiErrorMessage } from "@/lib/http/api-client";
import { aiConnectionsApi } from "@/lib/features/operations/ai-api";
import { aiKeys, aiQueryPolicy } from "@/lib/features/operations/ai-query-keys";
import { useAiText } from "./ai-copy";
import { AiSubscriptionCard } from "./ai-subscription-card";

const STATUS = {
  CONNECTED: "Connected",
  DISABLED: "Off",
  ERROR: "Key refused by OpenAI",
  NOT_CONNECTED: "Not connected",
} as const;
const KEY_ERRORS: Record<string, string> = {
  AI_KEY_FORMAT_INVALID: "This does not look like an OpenAI key.",
  AI_KEY_INVALID: "OpenAI does not accept this key.",
  AI_KEY_NO_ACCESS: "This key has no access to models.",
  AI_KEY_CHECK_UNAVAILABLE: "OpenAI did not answer. Try again.",
};

export function AiConnectionsPanel({ workspaceId }: { workspaceId: string }) {
  const t = useAiText();
  const query = useQuery({
    queryKey: aiKeys.connections(workspaceId),
    queryFn: () => aiConnectionsApi.list(workspaceId),
    ...aiQueryPolicy,
  });
  if (query.isLoading) return <p role="status">{t("Loading connections…")}</p>;
  if (query.isError || !query.data)
    return (
      <ErrorState
        text={t("Connections could not be loaded.")}
        onRetry={() => void query.refetch()}
        retryLabel={t("Retry")}
      />
    );
  return (
    <div className="space-y-4">
      {/* The keys start both cards anew for another workspace, so a pending change stays with its own. */}
      <AiSubscriptionCard
        key={workspaceId}
        workspaceId={workspaceId}
        subscription={query.data.subscription}
        canManage={query.data.canManage}
      />
      {query.data.connections.map((connection) => (
        <OpenAiKeyCard
          key={`${workspaceId}:${connection.kind}`}
          workspaceId={workspaceId}
          connection={connection}
          canManage={query.data.canManage}
        />
      ))}
    </div>
  );
}

function OpenAiKeyCard({
  workspaceId,
  connection,
  canManage,
}: {
  workspaceId: string;
  connection: AiProviderConnectionView;
  canManage: boolean;
}) {
  const t = useAiText();
  const client = useQueryClient();
  const inputId = useId();
  // The key lives only in the field: mutation variables and errors stay in the query cache.
  const field = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const { kind, status } = connection;
  const saved = status !== "NOT_CONNECTED";
  const change = useMutation({
    gcTime: 0,
    mutationFn: async (action: "SAVE" | "TURN_ON" | "TURN_OFF" | "DELETE"): Promise<AiProviderConnections> => {
      try {
        if (action === "DELETE") return await aiConnectionsApi.remove(workspaceId, kind);
        if (action === "SAVE")
          return await aiConnectionsApi.saveKey(workspaceId, kind, field.current?.value.trim() ?? "");
        return await aiConnectionsApi.setEnabled(workspaceId, kind, action === "TURN_ON");
      } catch (error) {
        throw new Error(apiErrorMessage(error));
      }
    },
    onSuccess: (data) => {
      if (field.current) field.current.value = "";
      setFilled(false);
      client.setQueryData(aiKeys.connections(workspaceId), data);
      void client.invalidateQueries({
        queryKey: aiKeys.configuration(workspaceId),
      });
    },
  });
  const errorCode = change.error?.message ?? "";
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">{t("OpenAI API key")}</h3>
        <p
          className={`text-sm ${status === "CONNECTED" ? "text-emerald-300" : status === "ERROR" ? "text-rose-300" : "text-neutral-400"}`}
        >
          {t(STATUS[status])}
          {connection.hint ? ` · ${connection.hint}` : ""}
        </p>
      </div>
      <p className="mt-2 text-sm text-neutral-400">
        {status === "CONNECTED"
          ? t("Requests are billed to this key by OpenAI.")
          : connection.serverKeyAvailable
            ? t("The Nexeloq server key is used.")
            : t("No key is available. AI requests will not run.")}
      </p>
      {canManage ? (
        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate("SAVE");
          }}
        >
          <div className="min-w-64 flex-1">
            <FormField label={<label htmlFor={inputId}>{t("New key")}</label>}>
              <Input
                id={inputId}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-…"
                ref={field}
                onChange={(event) => setFilled(Boolean(event.target.value.trim()))}
              />
            </FormField>
          </div>
          <Button type="submit" disabled={!filled || change.isPending}>
            {change.isPending ? t("Checking…") : t("Check and save")}
          </Button>
          {saved ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={change.isPending}
                onClick={() =>
                  change.mutate(status === "DISABLED" ? "TURN_ON" : "TURN_OFF")
                }
              >
                {status === "DISABLED" ? t("Turn on") : t("Turn off")}
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={change.isPending}
                onClick={() => change.mutate("DELETE")}
              >
                {t("Delete key")}
              </Button>
            </>
          ) : null}
        </form>
      ) : null}
      {change.isError ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {t(
            KEY_ERRORS[errorCode] ?? "Change was not saved. Try again.",
          )}
        </p>
      ) : null}
    </Card>
  );
}
