"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { File, Image as ImageIcon, Mic, Video } from "lucide-react";
import { Modal } from "@/components/ui/primitives";
import { ChatVideoPreview } from "./chat-video-preview";
import { useVisibleImagePreview } from "./use-visible-image-preview";
import type { ChatAttachment } from "./types";
import { useUiText } from "@/i18n/ui-text";

const icons = { image: ImageIcon, audio: Mic, video: Video, file: File };

/** The adapter authorizes access to each attachment. */
export function AttachmentPreview({ attachment, integrateMedia = false }: { attachment: ChatAttachment; integrateMedia?: boolean }) {
  if (attachment.kind === "video" && attachment.openVideo) {
    return <ChatVideoPreview key={attachment.id} attachment={attachment} integrateMedia={integrateMedia} />;
  }
  return <DownloadableAttachment attachment={attachment} integrateMedia={integrateMedia} />;
}

function DownloadableAttachment({ attachment, integrateMedia }: { attachment: ChatAttachment; integrateMedia: boolean }) {
  const tx = useUiText();
  const { element, preview } = useVisibleImagePreview(attachment);
  const Icon = icons[attachment.kind];
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  useEffect(() => () => {
    controller.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, [attachment.id]);
  const release = () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; setUrl(null); };
  const open = async () => {
    if (!attachment.load || loading) return;
    controller.current?.abort();
    const next = new AbortController(); controller.current = next;
    setLoading(true); setError(false);
    try {
      const blob = await attachment.load(next.signal);
      if (next.signal.aborted) return;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      const value = URL.createObjectURL(blob); objectUrl.current = value;
      if (attachment.kind === "file") {
        const link = document.createElement("a"); link.href = value; link.download = attachment.name; document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => { URL.revokeObjectURL(value); if (objectUrl.current === value) objectUrl.current = null; }, 1_000);
      } else setUrl(value);
    } catch { if (!next.signal.aborted) setError(true); }
    finally { if (!next.signal.aborted) setLoading(false); }
  };
  const content = <><Icon size={20} className="shrink-0" aria-hidden /><span className="min-w-0"><span className="block break-all text-sm">{attachment.name}</span>{attachment.sizeLabel ? <span className="block text-xs opacity-70">{attachment.sizeLabel}</span> : null}</span></>;
  const className = "mt-2 flex min-h-11 min-w-0 w-full items-center gap-3 rounded-lg border border-white/10 px-3 py-2 text-left text-neutral-100";
  return <div ref={element} className={attachment.previewOnScroll ? "min-h-12" : undefined}>
    {preview ? (
      <button type="button" onClick={() => setUrl(preview)} aria-label={tx("Open {name}", { name: attachment.name })} className={integrateMedia ? "block w-full overflow-hidden rounded-md" : "mt-2 block w-full overflow-hidden rounded-lg"}>
        <Image unoptimized width={attachment.dimensions?.width ?? 640} height={attachment.dimensions?.height ?? 480} src={preview} alt={attachment.name}
          className={integrateMedia ? "mx-auto block h-auto max-h-80 max-w-full object-contain" : "max-h-72 w-full object-contain"} />
      </button>
    ) : attachment.load ? <button type="button" disabled={loading} onClick={() => void open()} className={`${className} hover:bg-white/5`}>{content}<span className="ml-auto text-xs">{loading ? tx("Loading…") : attachment.kind === "file" ? tx("Download") : tx("Open")}</span></button> : attachment.url ? <a className={`${className} hover:bg-white/5`} href={attachment.url} target="_blank" rel="noopener noreferrer">{content}</a> : <div className={className}>{content}<span className="ml-auto text-[10px] text-neutral-400">{tx("Unavailable")}</span></div>}
    {error ? <p role="alert" className="mt-1 text-xs text-rose-300">{tx("Media unavailable. Open again to retry.")}</p> : null}
    <Modal open={!!url} onClose={release} title={attachment.name} size="xl">
      {url && attachment.kind === "image" ? <Image unoptimized width={900} height={700} src={url} alt={attachment.name} className="max-h-[70dvh] w-full object-contain" /> : null}
      {url && attachment.kind === "audio" ? <audio controls preload="none" src={url} className="w-full" /> : null}
      {url && attachment.kind === "video" ? <video controls preload="none" src={url} className="max-h-[70dvh] w-full" /> : null}
    </Modal>
  </div>;
}
