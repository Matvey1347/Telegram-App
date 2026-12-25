"use client";

import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button, Modal } from "./primitives";

/** Asked when a window with unsaved answers is closed: keep the draft, return, or delete what was typed. */
export function ExitDialog({ open, drafts = true, loading, error, onSave, onStay, onDiscard }: {
  open: boolean; drafts?: boolean; loading?: boolean; error?: string; onSave: () => void; onStay: () => void; onDiscard: () => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const title = drafts ? (ru ? "Сохранить черновик?" : "Save draft?") : (ru ? "Отменить изменения?" : "Discard changes?");
  return <Modal open={open} loading={loading} title={title} closeLabel={ru ? "Назад" : "Back"} onClose={onStay}>
    <div className="nx-exit grid grid-cols-2 gap-2 pt-2">
      {drafts && <p className="col-span-2 mb-1 text-[13px] text-neutral-500">
        {ru ? "Набранное останется в черновиках, можно продолжить позже." : "Your answers stay in drafts, so you can continue later."}</p>}
      {error && <p role="alert" className="col-span-2 text-sm text-rose-300">{error}</p>}
      {/* useWorkspaceModalDrafts already autosaves every meaningful change in this browser. */}
      {drafts && <Button className="col-span-2" loading={loading} onClick={onSave}>{ru ? "Сохранить черновик" : "Save draft"}</Button>}
      <Button variant="secondary" onClick={onStay}>{ru ? "Вернуться" : "Continue editing"}</Button>
      <Button variant="danger-soft" onClick={onDiscard}>
        {drafts ? (ru ? "Удалить набранное" : "Delete draft") : (ru ? "Отменить изменения" : "Discard changes")}</Button>
    </div>
  </Modal>;
}
