"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { clientChannelsKey, clientLinksKey, useLinkText } from "./crm-client-link-text";
import { parseRegionalLinks } from "./parse-regional-links";

type Entry = { name: string; url: string };
type Result = Entry & { status: "verified" | "unverified" | "otherChannel" | "invalidRegional" | "duplicate" | "failed" };

export function RegionalLinksForm({ advertiserId, channelId, existingUrls, onBusyChange }: {
  advertiserId: string; channelId: string; existingUrls: string[]; onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useLinkText();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [queue, setQueue] = useState<Entry[] | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [waitKind, setWaitKind] = useState<"flood" | "wait">("wait");
  const [ready, setReady] = useState(true);
  const [stopped, setStopped] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => { setReady(true); setWait(0); }, wait * 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  const parsed = useMemo(() => parseRegionalLinks(text, existingUrls), [text, existingUrls]);

  async function submit(items: Entry[], start: number) {
    setQueue(items);
    setBusy(true);
    onBusyChange?.(true);
    let paused = false;
    try {
      for (let i = start; i < items.length && alive.current; i++) {
        if (i > start) await new Promise(resolve => setTimeout(resolve, 1100));
        if (!alive.current) break;
        const entry = items[i];
        try {
          const response = await telegramAdSalesApi.createRegionalLink(advertiserId, { channelId, ...entry });
          if (response.state === "flood" || response.state === "wait") {
            paused = true; setReady(false); setWaitKind(response.state); setWait(response.retryAfterSeconds); break;
          }
          const status = response.state === "mismatch" ? "otherChannel"
            : response.state === "invalid" ? "invalidRegional"
            : response.verification === "match" ? "verified" : "unverified";
          setResults(rows => [...rows, { ...entry, status }]);
        } catch (error) {
          const failure = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
          const status = failure?.status === 409 && failure.data?.message === "This client already has this link" ? "duplicate" : "failed";
          setResults(rows => [...rows, { ...entry, status }]);
        }
      }
    } finally {
      if (alive.current) setBusy(false);
      if (!paused || !alive.current) onBusyChange?.(false);
      void queryClient.invalidateQueries({ queryKey: clientChannelsKey(advertiserId) });
      void queryClient.invalidateQueries({ queryKey: clientLinksKey(advertiserId) });
    }
  }

  const descriptions = {
    verified: t("crmClients.links.verified"), unverified: t("crmClients.links.unverified"),
    otherChannel: t("crmClients.links.otherChannel"), duplicate: t("crmClients.links.duplicates"),
    invalidRegional: t("crmClients.links.invalidRegional"),
    failed: t("crmClients.links.failed"),
  };
  return <div className="space-y-2">
    <p className="text-xs text-neutral-400">{t("crmClients.links.regionalFormat")}</p>
    <StepField label={t("crmClients.links.regionalInput")}>
      <textarea aria-label={t("crmClients.links.regionalInput")} value={text} disabled={busy || Boolean(queue && !stopped && results.length < queue.length)}
        className="min-h-28 w-full rounded border border-neutral-700 bg-neutral-950 p-2 text-sm text-neutral-100"
        onChange={event => { setText(event.target.value); setQueue(null); setResults([]); setWait(0); setReady(true); setStopped(false); onBusyChange?.(false); }} />
    </StepField>
    {!queue && <>
      {parsed.links.length > 0 && <div><p>{t("crmClients.links.toAdd")}</p><ul>{parsed.links.map((item, index) => <li key={index} className="break-all text-sm">{item.name} · {item.url}</li>)}</ul></div>}
      {parsed.duplicates.length > 0 && <div><p>{t("crmClients.links.duplicates")}</p><ul>{parsed.duplicates.map((item, index) => <li key={index} className="break-all text-sm">{item.name} · {item.url}</li>)}</ul></div>}
      {parsed.unrecognized.length > 0 && <div><p>{t("crmClients.links.unrecognized")}</p><ul>{parsed.unrecognized.map((line, index) => <li key={index} className="break-all text-sm">{line}</li>)}</ul></div>}
      <Button type="button" disabled={!parsed.links.length || busy} onClick={() => void submit(parsed.links, 0)}>{t("crmClients.links.addLinks")}</Button>
    </>}
    {queue && <>
      <p role="status" className="text-xs text-neutral-400">{t("crmClients.links.progress", { done: String(results.length), total: String(queue.length) })}</p>
      <ul>{results.map((item, index) => <li key={index} className="break-all text-sm">{item.name} · {item.url} — {descriptions[item.status]}</li>)}</ul>
      {wait > 0 && <p role="status" className="text-xs text-amber-200">{t(waitKind === "flood" ? "crmClients.links.wait" : "crmClients.links.waitLocal", { seconds: String(wait) })}</p>}
      {stopped && <p role="status" className="text-xs text-amber-200">{t("crmClients.links.stopped")}</p>}
      {!busy && !stopped && results.length < queue.length && <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!ready} onClick={() => void submit(queue, results.length)}>{t("crmClients.links.retry")}</Button>
        <Button type="button" variant="secondary" onClick={() => { setStopped(true); setWait(0); onBusyChange?.(false); }}>{t("crmClients.links.stopAdding")}</Button>
      </div>}
      {!busy && results.length === queue.length && results.some(item => item.status === "failed") && <Button type="button" variant="secondary" onClick={() => {
        setText(results.filter(item => item.status === "failed").map(item => `${item.name} - ${item.url}`).join("\n"));
        setQueue(null); setResults([]);
      }}>{t("crmClients.links.retryFailed")}</Button>}
    </>}
  </div>;
}
