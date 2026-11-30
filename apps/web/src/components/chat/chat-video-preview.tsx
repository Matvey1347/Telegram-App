"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Play } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import type { ChatAttachment } from "./types";

export function ChatVideoPreview({ attachment, integrateMedia }: { attachment: ChatAttachment; integrateMedia: boolean }) {
  const { t } = useI18n();
  const [source, setSource] = useState<{ url: string; downloadUrl: string }>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function open() {
    if (!attachment.openVideo || loading) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setSource(undefined);
    setFailed(false);
    try {
      const next = await attachment.openVideo(controller.signal);
      if (!controller.signal.aborted) setSource(next);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <div className={`overflow-hidden rounded-lg bg-black/25 ${integrateMedia ? "" : "mt-2"}`}>
    {source && !failed ? (
      <video src={source.url} crossOrigin="use-credentials" controls playsInline autoPlay
        aria-label={attachment.name} preload="metadata"
        className="mx-auto block max-h-[55dvh] w-full bg-black object-contain"
        onError={() => setFailed(true)} />
    ) : (
      <button type="button" disabled={loading} onClick={() => void open()}
        aria-label={t("crmThread.playVideo")}
        className="flex min-h-20 w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/5 disabled:opacity-60">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-sky-500/20 text-sky-100"><Play size={18} aria-hidden /></span>
        <span className="min-w-0 flex-1 text-sm">
          <span className="block truncate">{loading ? t("crmThread.loadingVideo") : t("crmThread.playVideo")}</span>
          {attachment.sizeLabel && <span className="block text-xs opacity-70">{attachment.sizeLabel}</span>}
        </span>
      </button>
    )}
    {failed && <p role="alert" className="px-3 py-2 text-xs text-rose-200">{t("crmThread.videoPlaybackFailed")}</p>}
    {source && <a href={source.downloadUrl} referrerPolicy="no-referrer"
      className="inline-flex min-h-8 items-center gap-1.5 px-3 text-xs text-sky-200 hover:underline">
      <Download size={14} aria-hidden />{t("crmThread.downloadVideo")}
    </a>}
  </div>;
}
