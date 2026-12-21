import { EditDeleteActions } from "@/components/ui/primitives";

export const settingsCardGrid =
  "grid min-w-0 items-start grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-2";
export const settingsCardRow = "flex min-w-0 flex-wrap items-center gap-2 p-2";
export const settingsCardContent =
  "flex min-w-0 grow basis-48 items-center gap-2 text-left";
export const settingsCardTitle = "block truncate font-semibold text-white";
export const settingsCardDetails = "mt-0.5 block text-xs text-neutral-400 [overflow-wrap:anywhere]";

export function AiPostingSettingsCardActions({
  onEdit,
  editLabel,
  onDelete,
  deleteLabel,
  deleteTitle,
}: {
  onEdit: () => void;
  editLabel: string;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
}) {
  return (
    <EditDeleteActions
      className="ml-auto"
      onEdit={onEdit}
      editLabel={editLabel}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle={deleteTitle}
    />
  );
}
