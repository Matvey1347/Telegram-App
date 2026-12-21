import { IconButton } from "@/components/ui/buttons";

export function TemplateCardActions({
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
  deleteDisabled = false,
}: {
  editLabel: string;
  deleteLabel: string;
  onEdit: () => void;
  onDelete: () => void;
  deleteDisabled?: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <IconButton
        size="sm"
        aria-label={editLabel}
        title={editLabel}
        onClick={onEdit}
      />
      <IconButton
        kind="delete"
        size="sm"
        aria-label={deleteLabel}
        title={deleteLabel}
        disabled={deleteDisabled}
        onClick={onDelete}
      />
    </div>
  );
}
