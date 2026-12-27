"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useUiText } from "@/i18n/ui-text";
import { escapeTelegramPreviewHtml, renderTelegramPreviewInlineMarkup } from "@/components/features/telegram/telegram/telegram-post-preview-markup";

/** Preserve URLs before rendering markup, so formatting cannot alter their destinations. */
export function renderLinkifiedMessage(text: string, formatted: boolean) {
  const links: string[] = [];
  const protectedText = text.replace(/https?:\/\/[^\s<>"'`]+/gi, (match) => {
    const address = match.replace(/(?:\*\*|__|\+\+|~~|\|\|)+$/, "").replace(/[.,!?;:]+$/, "");
    const index = links.push(address) - 1;
    return `\uE400${index}\uE401${match.slice(address.length)}`;
  });
  const html = formatted ? renderTelegramPreviewInlineMarkup(protectedText) : escapeTelegramPreviewHtml(protectedText);
  return html.replace(/\uE400(\d+)\uE401/g, (_match, index: string) => {
    const address = escapeTelegramPreviewHtml(links[Number(index)] ?? "");
    return `<a href="${address}" class="text-blue-300 underline">${address}</a>`;
  });
}

export function CrmCopyMessageLinks({ children }: { children: ReactNode }) {
  const tx = useUiText();
  const [notice, setNotice] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const copy = async (event: MouseEvent<HTMLSpanElement>) => {
    const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!target || !event.currentTarget.contains(target)) return;
    const address = target.getAttribute("href");
    if (!address || !/^(https?:\/\/|mailto:)/i.test(address)) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(address);
      setNotice("copied");
    } catch {
      setNotice("failed");
    }
  };

  return <span onClick={copy}>{children}{notice && <span role="status" className="ml-2 rounded bg-neutral-800 px-2 py-1 text-xs text-white">{notice === "copied" ? tx("Copied") : tx("Could not copy. Select the text to copy it.")}</span>}</span>;
}
