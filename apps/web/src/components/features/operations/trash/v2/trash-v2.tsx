"use client";

import { Trash2 } from "lucide-react";
import { EmptyState, ErrorState, TableLoadingState } from "@/components/ui/primitives";
import { Card, PageHeader, Row } from "@/components/ui/v2/primitives";
import type { TrashItem } from "@/lib/features/operations/trash-api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";

/** As in the prototype: one row per deleted record, a tap brings it back. */
export function TrashV2({ items, loading, failed, rows, restoring, onRestore }: {
  items: TrashItem[];
  loading: boolean;
  failed: boolean;
  rows: number;
  restoring: boolean;
  onRestore: (item: TrashItem) => void;
}) {
  const tx = useUiText();
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <div className="space-y-3">
      <PageHeader
        title={ru ? "Корзина" : "Trash"}
        subtitle={ru ? "Удалённые записи финансов можно вернуть в течение 90 дней" : "Deleted Finance data can be restored for 90 days"}
      />
      {loading ? <TableLoadingState text={tx("Loading trash")} columns={2} rows={rows} />
        : failed ? <ErrorState text={ru ? "Корзина не загрузилась" : "Failed to load trash"} />
        : !items.length ? <EmptyState text={ru ? "Корзина пустая" : "Trash is empty"} />
        : (
          <Card className="!py-1">
            {items.map((item) => (
              <button key={`${item.kind}:${item.id}`} type="button" disabled={restoring} onClick={() => onRestore(item)}
                className="block w-full border-b border-neutral-800 text-left last:border-0 disabled:opacity-50">
                <Row
                  avatar={<span className="grid size-10 place-items-center rounded-xl bg-neutral-800"><Trash2 size={18} aria-hidden /></span>}
                  title={item.name}
                  caption={
                    <>
                      {tx(item.kind.replaceAll("_", " "))} · {tx(item.product)} ·{" "}
                      <span className={item.daysRemaining <= 7 ? "text-rose-300" : undefined}>
                        {ru ? `осталось дней: ${item.daysRemaining}` : `${item.daysRemaining} days left`}
                      </span>
                      {" · "}{ru ? "до" : "until"} {new Date(item.expiresAt).toLocaleDateString(ru ? "ru-RU" : "en-US")}
                    </>
                  }
                  amount={<span className="text-[13px] font-medium text-blue-300">{ru ? "Вернуть" : "Restore"}</span>}
                />
              </button>
            ))}
          </Card>
        )}
    </div>
  );
}
