import { Button } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export type AiPostingFeedbackSuggestion = {
  id: string;
  type?: "add_rule" | "set_ending" | "append_description";
  text?: string;
  value?: string;
  key?: string;
  reason?: string;
};

export function AiPostingFeedbackSuggestion({
  item,
  pending,
  onConfirm,
}: {
  item: AiPostingFeedbackSuggestion;
  pending: boolean;
  onConfirm: () => void;
}) {
  const tx = useUiText();
  const summary =
    item.type === "add_rule"
      ? tx("Add rule: {text}", { text: item.text ?? "" })
      : item.type === "append_description"
        ? tx("Add to the description: {text}", { text: item.text ?? "" })
        : item.type === "set_ending"
          ? tx("Replace the ending: {text}", { text: item.value ?? "" })
          : `${item.key ?? tx("Correction")} → ${item.value ?? item.text ?? ""}`;
  return (
    <div className="rounded-lg border border-blue-900/60 bg-blue-950/20 p-3 text-sm">
      <p>
        <strong>{tx("Suggestion:")}</strong> {summary}
      </p>
      <p className="mt-1 text-neutral-300">{item.reason}</p>
      <Button
        className="mt-2"
        variant="secondary"
        disabled={pending}
        onClick={onConfirm}
      >
        {tx("Confirm and apply")}
      </Button>
    </div>
  );
}
