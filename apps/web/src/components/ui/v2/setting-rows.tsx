"use client";

import { ChevronRight } from "lucide-react";
import Link from "@/components/navigation/link";
import { useState, type ReactNode } from "react";
import { Modal } from "./modal";

export type SettingRow = { id: string; title: string; caption?: ReactNode } & (
  | { href: string; content?: never }
  | { content: ReactNode; href?: never }
);

const rowClass = "flex min-h-14 w-full items-center gap-3 border-b border-neutral-800 px-4 py-3 text-left last:border-0 hover:bg-neutral-950 focus-visible:outline-2";

/** The v2 settings screen: a list of rows, each opens its own window or page. */
export function SettingRows({ rows }: { rows: readonly SettingRow[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rows.find((row) => row.id === openId);
  return (
    <>
      <div className="max-w-3xl overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-900">
        {rows.map((row) => {
          const body = <>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block text-[15px] font-[640]">{row.title}</span>
              {row.caption && <span className="block text-[13px] text-neutral-500">{row.caption}</span>}
            </span>
            <ChevronRight size={18} aria-hidden className="shrink-0 text-neutral-500" />
          </>;
          return row.href
            ? <Link key={row.id} href={row.href} aria-label={row.title} className={rowClass}>{body}</Link>
            : <button key={row.id} type="button" aria-label={row.title} className={rowClass} onClick={() => setOpenId(row.id)}>{body}</button>;
        })}
      </div>
      <Modal
        open={!!open}
        title={open?.title ?? ""}
        onClose={() => {
          // A window opened from inside this one handles Escape first.
          if (!document.querySelector("[data-app-modal]")) setOpenId(null);
        }}
      >
        <div className="nx-setting">{open?.content}</div>
      </Modal>
    </>
  );
}
