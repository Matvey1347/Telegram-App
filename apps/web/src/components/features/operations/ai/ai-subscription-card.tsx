"use client";
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AiProviderConnections,
  AiSubscriptionSettings,
  AiSubscriptionView,
} from "@telegram-system/shared";
import { Button, Card, Checkbox } from "@/components/ui/primitives";
import { aiSubscriptionApi } from "@/lib/features/operations/ai-api";
import { aiKeys } from "@/lib/features/operations/ai-query-keys";
import { useAiText } from "./ai-copy";

const STATUS = {
  CONNECTED: "Connected",
  DISABLED: "Off",
  ERROR: "Sign-in ended. Connect again.",
  NOT_CONNECTED: "Not connected",
} as const;
const SECURITY_SETTINGS = "https://chatgpt.com/#settings/Security";
const POLL_MS = 3000;

export function AiSubscriptionCard({
  workspaceId,
  subscription,
  canManage,
}: {
  workspaceId: string;
  subscription: AiSubscriptionView;
  canManage: boolean;
}) {
  const t = useAiText();
  const client = useQueryClient();
  const listKey = aiKeys.connections(workspaceId);
  const loginKey = [...listKey, "login"];
  const { status, hint, limitedUntil } = subscription;
  const saved = status !== "NOT_CONNECTED";
  const login = useQuery({
    queryKey: loginKey,
    queryFn: () => aiSubscriptionApi.loginStatus(workspaceId),
    enabled: canManage,
    // The one-time code leaves memory with the screen.
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.status === "WAITING" ? POLL_MS : false),
  });
  const waiting = login.data?.status === "WAITING" ? login.data : null;
  const connected = login.data?.status === "CONNECTED";
  useEffect(() => {
    if (connected) void client.invalidateQueries({ queryKey: aiKeys.connections(workspaceId), exact: true });
  }, [connected, client, workspaceId]);
  const signIn = useMutation({
    // The code is never kept here: only a screen that is still open reads it from the login query.
    mutationFn: async (action: "START" | "CANCEL") => {
      await (action === "START" ? aiSubscriptionApi.startLogin(workspaceId) : aiSubscriptionApi.cancelLogin(workspaceId));
    },
    onSuccess: () => client.refetchQueries({ queryKey: loginKey, type: "active" }),
  });
  const change = useMutation({
    mutationFn: (settings: AiSubscriptionSettings | "DELETE"): Promise<AiProviderConnections> =>
      settings === "DELETE" ? aiSubscriptionApi.remove(workspaceId) : aiSubscriptionApi.update(workspaceId, settings),
    onSuccess: (data) => client.setQueryData(listKey, data),
  });
  const busy = change.isPending || signIn.isPending;
  const option = (key: "useForText" | "useForImages", label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox
        checked={subscription[key]}
        disabled={!canManage || busy}
        onChange={(event) => change.mutate({ [key]: event.target.checked })}
      />
      {t(label)}
    </label>
  );
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">{t("ChatGPT subscription")}</h3>
        <p
          className={`text-sm ${status === "CONNECTED" ? "text-emerald-300" : status === "ERROR" ? "text-rose-300" : "text-neutral-400"}`}
        >
          {t(STATUS[status])}
          {hint ? ` · ${hint}` : ""}
        </p>
      </div>
      <p className="mt-2 text-sm text-neutral-400">
        {t("AI Posting writes posts and draws pictures within your plan limits instead of API money. Requests run one at a time. Web image search still uses the API key.")}
      </p>
      {limitedUntil ? (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("The plan limit is reached. Next try after")}{" "}
          {new Date(limitedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </p>
      ) : null}
      {saved ? (
        <div className="mt-4 space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("Use the subscription for")}</legend>
            {option("useForText", "Texts, plans and checks")}
            {option("useForImages", "Pictures")}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("If the plan limit is reached or the request fails")}</legend>
            {([true, false] as const).map((toApi) => (
              <label key={String(toApi)} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`subscription-fallback-${workspaceId}`}
                  className="size-4 accent-blue-600"
                  checked={subscription.fallbackToApi === toApi}
                  disabled={!canManage || busy}
                  onChange={() => change.mutate({ fallbackToApi: toApi })}
                />
                {t(toApi ? "Continue on the API key" : "Stop and show the error")}
              </label>
            ))}
          </fieldset>
        </div>
      ) : null}
      {canManage && waiting?.url && waiting.code ? (
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm">
          <li>
            {t("Turn on device code sign-in in ChatGPT, once.")}{" "}
            <a className="text-blue-300 underline" href={SECURITY_SETTINGS} target="_blank" rel="noreferrer">
              {t("Open ChatGPT security settings")}
            </a>
          </li>
          <li>
            <a className="text-blue-300 underline" href={waiting.url} target="_blank" rel="noreferrer">
              {t("Open the OpenAI sign-in page")}
            </a>{" "}
            {t("and enter this code:")}{" "}
            <strong className="select-all font-mono text-base tracking-wider">{waiting.code}</strong>
          </li>
          <li>{t("Return here. The connection appears by itself. The code works for 15 minutes.")}</li>
        </ol>
      ) : null}
      {canManage ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {waiting ? (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => signIn.mutate("CANCEL")}>
              {t("Cancel sign-in")}
            </Button>
          ) : (
            <Button
              type="button"
              variant={status === "CONNECTED" || status === "DISABLED" ? "secondary" : "primary"}
              disabled={busy}
              onClick={() => signIn.mutate("START")}
            >
              {signIn.isPending ? t("Getting a code…") : t(saved ? "Connect again" : "Connect ChatGPT")}
            </Button>
          )}
          {saved ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => change.mutate({ enabled: status === "DISABLED" })}
              >
                {t(status === "DISABLED" ? "Turn on" : "Turn off")}
              </Button>
              <Button type="button" variant="danger" disabled={busy} onClick={() => change.mutate("DELETE")}>
                {t("Disconnect")}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {canManage ? (
        <p className="mt-3 text-xs text-neutral-400">
          {t("Connect only your own ChatGPT account. Nexeloq does not see the password.")}
        </p>
      ) : null}
      {signIn.isError || login.data?.status === "FAILED" || login.data?.status === "EXPIRED" ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {t(
            login.data?.status === "EXPIRED" && !signIn.isError
              ? "The code has expired. Get a new one."
              : "Sign-in did not work. Check that device code sign-in is on in ChatGPT and try again.",
          )}
        </p>
      ) : null}
      {change.isError ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {t("Change was not saved. Try again.")}
        </p>
      ) : null}
    </Card>
  );
}
