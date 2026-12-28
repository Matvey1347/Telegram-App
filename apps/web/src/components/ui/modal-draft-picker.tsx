"use client";

import { Plus } from "lucide-react";
import type {
  WorkspaceDraftAvatar,
  WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button, Card, IconButton } from "./primitives";

const MAX_AVATARS = 3;

const EN = {
  channels: (count: number) => `${count} channels selected`,
  title: "Saved drafts", hint: "Continue, delete, or start with a clean form.", untitled: "Untitled draft",
  saved: "Saved", remove: "Delete draft", resume: "Continue draft", create: "Create new",
};
const RU: typeof EN = {
  channels: (count) => `Каналов выбрано: ${count}`,
  title: "Сохранённые черновики", hint: "Продолжи черновик, удали его или начни заново.", untitled: "Черновик без названия",
  saved: "Сохранён", remove: "Удалить черновик", resume: "Продолжить черновик", create: "Начать заново",
};

function DraftAvatars({ avatars, text }: { avatars?: WorkspaceDraftAvatar[]; text: typeof EN }) {
  if (!avatars?.length) return null;
  const visible = avatars.slice(0, MAX_AVATARS);
  return (
    <div
      className="flex shrink-0 -space-x-1"
      aria-label={text.channels(avatars.length)}
    >
      {visible.map((avatar, index) => (
        <IconAvatar
          key={`${avatar.label}:${index}`}
          icon={
            avatar.icon ??
            (avatar.imageUrl
              ? {
                  type: "image",
                  id: avatar.imageUrl,
                  url: avatar.imageUrl,
                  name: avatar.label,
                }
              : null)
          }
          label={avatar.label}
          size="sm"
          decorative
          className="ring-2 ring-neutral-950"
        />
      ))}
      {avatars.length > MAX_AVATARS ? (
        <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-md bg-neutral-800 px-1 text-xs text-neutral-300 ring-2 ring-neutral-950">
          +{avatars.length - MAX_AVATARS}
        </span>
      ) : null}
    </div>
  );
}

export function ModalDraftPicker<T>({
  drafts,
  titleFor,
  onContinue,
  onDelete,
  onCreateNew,
  createDisabled = false,
  ru,
}: {
  drafts: WorkspaceFormDraft<T>[];
  titleFor?: (form: T) => string;
  onContinue: (draft: WorkspaceFormDraft<T>) => void;
  onDelete: (draft: WorkspaceFormDraft<T>) => void;
  onCreateNew: () => void;
  createDisabled?: boolean;
  /** Only for a window outside the interface language; by default the picker follows it. */
  ru?: boolean;
}) {
  const interfaceRu = useOptionalI18n()?.locale === "ru";
  const russian = ru || interfaceRu;
  const text = russian ? RU : EN;
  if (!drafts.length) return null;
  return (
    <Card className="space-y-3 border-blue-900/60 bg-blue-950/10">
      <div>
        <p className="font-medium text-white">{text.title}</p>
        <p className="text-xs text-slate-400">
          {text.hint}
        </p>
      </div>
      <div className="space-y-2">
        {drafts.map((draft) => {
          const title =
            draft.preview?.title ?? titleFor?.(draft.form) ?? text.untitled;
          return (
            <div
              key={draft.id}
              className="relative grid min-w-0 gap-3 rounded-lg border border-slate-800 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
              <button
                type="button"
                aria-hidden="true"
                tabIndex={-1}
                onClick={() => onContinue(draft)}
                className="absolute inset-0 z-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
              />
              <div className="pointer-events-none relative z-10 flex min-w-0 items-center gap-2.5">
                {draft.preview?.icon ? (
                  <IconAvatar
                    icon={draft.preview.icon}
                    label={title}
                    size="sm"
                    decorative
                  />
                ) : null}
                <DraftAvatars avatars={draft.preview?.avatars} text={text} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-100">
                    {title}
                  </p>
                  {draft.preview?.subtitle ? (
                    <p className="truncate text-xs text-slate-400">
                      {draft.preview.subtitle}
                    </p>
                  ) : null}
                  {draft.preview?.detail || draft.preview?.badge ? (
                    <p className="text-xs text-slate-500">
                      {draft.preview.detail}
                      {draft.preview.detail && draft.preview.badge ? " · " : ""}
                      {draft.preview.badge}
                    </p>
                  ) : null}
                  <p className="text-xs text-slate-500">
                    {text.saved} {new Date(draft.updatedAt).toLocaleString(russian ? "ru-RU" : undefined)}
                  </p>
                </div>
              </div>
              <div className="relative z-10 flex shrink-0 justify-end gap-2">
                <IconButton
                  type="button"
                  kind="delete"
                  aria-label={`${text.remove} ${title}`}
                  title={text.remove}
                  onClick={() => onDelete(draft)}
                />
                <IconButton
                  type="button"
                  aria-label={`${text.resume} ${title}`}
                  title={text.resume}
                  onClick={() => onContinue(draft)}
                />
              </div>
            </div>
          );
        })}
      </div>
      <Button type="button" disabled={createDisabled} onClick={onCreateNew}>
        <Plus size={15} /> {text.create}
      </Button>
    </Card>
  );
}
