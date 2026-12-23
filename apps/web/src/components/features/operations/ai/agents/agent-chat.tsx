"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Send } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentProposal } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { Textarea } from "@/components/ui/text-fields";
import { formatDateTime } from "@/lib/date-format";
import {
  agentKeys,
  agentsApi,
  leadChatApi,
} from "@/lib/features/operations/agents-api";
import type { AgentAct } from "./agent-card";
import { useAgentsText } from "./use-agents-text";

/** The lead agent only offers; the owner's click is what starts it. */
const accept = ({ type, agentKey, subjectKey }: AgentProposal) =>
  type === "ENABLE" || type === "DISABLE"
    ? agentsApi.setEnabled(agentKey, type === "ENABLE")
    : agentsApi.run(agentKey, {
        subjectKey: subjectKey ?? undefined,
        dryRun: type === "PREVIEW",
      });

export function AgentChat({
  workspaceId,
  busy,
  act,
}: {
  workspaceId: string;
  busy: boolean;
  act: AgentAct;
}) {
  const { t, locale } = useAgentsText();
  const client = useQueryClient();
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const queryKey = agentKeys.messages(workspaceId);
  const query = useQuery({
    queryKey,
    queryFn: leadChatApi.messages,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const send = useMutation({
    mutationFn: leadChatApi.send,
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      setText("");
    },
  });
  const messages = query.data?.messages ?? [];
  const last = messages.at(-1)?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, send.isPending]);
  const proposalText = ({
    type,
    agentName,
    subjectKey,
    subjectTitle,
  }: AgentProposal) =>
    type === "ENABLE" || type === "DISABLE"
      ? `${t(type === "ENABLE" ? "offerEnable" : "offerDisable")}: ${agentName}`
      : `${t(type === "RUN" ? "run" : "preview")}: ${agentName}, ${
          subjectKey ? subjectTitle : t("everywhere")
        }`;
  const submit = () => {
    if (text.trim() && !send.isPending) send.mutate(text.trim());
  };
  return (
    <section className="space-y-3">
      <h4 className="font-semibold text-neutral-100">{t("chat")}</h4>
      <div
        ref={list}
        aria-live="polite"
        className="max-h-96 space-y-3 overflow-y-auto"
      >
        {!messages.length && !query.isLoading ? (
          <p className="text-sm text-neutral-400">{t("chatEmpty")}</p>
        ) : null}
        {messages.map((message) => (
          <div
            key={message.id}
            className={`max-w-[90%] space-y-1 rounded-xl px-3 py-2 text-sm ${
              message.author === "OWNER"
                ? "ml-auto w-fit bg-blue-950/50 text-neutral-100"
                : "bg-neutral-950/55 text-neutral-200"
            }`}
          >
            <p className="text-xs text-neutral-400">
              {message.author === "OWNER" ? `${t("you")} · ` : ""}
              {formatDateTime(message.createdAt, locale)}
            </p>
            <p className="whitespace-pre-wrap break-words">{message.text}</p>
            {message.facts.length ? (
              <details className="text-xs text-neutral-400">
                <summary className="cursor-pointer text-blue-300">
                  {t("numbers")}
                </summary>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {message.facts.map((fact, index) => (
                    <li key={index} className="break-words">
                      {fact}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {message.proposal && message.id === last ? (
              <Button
                variant="secondary"
                disabled={busy || send.isPending}
                onClick={() => {
                  const { proposal } = message;
                  if (proposal) act(() => accept(proposal));
                }}
              >
                <Check aria-hidden="true" />
                {proposalText(message.proposal)}
              </Button>
            ) : null}
          </div>
        ))}
        {send.isPending ? (
          <p role="status" className="text-sm text-sky-300">
            {t("chatThinking")}
          </p>
        ) : null}
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block flex-1 text-sm">
          <span className="mb-1 block text-neutral-300">{t("chatLabel")}</span>
          <Textarea
            rows={2}
            maxLength={2000}
            value={text}
            placeholder={t("chatPlaceholder")}
            readOnly={send.isPending}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <Button type="submit" loading={send.isPending} disabled={!text.trim()}>
          <Send aria-hidden="true" />
          {t("send")}
        </Button>
      </form>
      {send.isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t("chatFailed")}
        </p>
      ) : null}
    </section>
  );
}
