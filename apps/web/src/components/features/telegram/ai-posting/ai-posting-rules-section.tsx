import { useState } from "react";
import { Button, Card, Input, ToggleRow } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export type AiPostingRule = {
  id: string;
  text: string;
  source: "feedback" | "manual";
  active: boolean;
  createdAt: string;
  feedbackId?: string;
};

export function AiPostingRulesSection({
  rules,
  onChange,
}: {
  rules: AiPostingRule[];
  onChange: (rules: AiPostingRule[]) => void;
}) {
  const tx = useUiText();
  const [text, setText] = useState("");
  const add = () => {
    const value = text.trim();
    if (!value) return;
    onChange([
      ...rules,
      {
        id: crypto.randomUUID(),
        text: value,
        source: "manual",
        active: true,
        createdAt: new Date().toISOString(),
      },
    ]);
    setText("");
  };
  return (
    <Card className="space-y-3 bg-neutral-900/60">
      <div>
        <h2 className="text-lg font-semibold">{tx("Mandatory channel rules")}</h2>
        <p className="mt-1 text-xs text-neutral-500">
          {tx("Active rules apply to planning, writing and review.")}
        </p>
      </div>
      {rules.map((rule) => (
        <div
          key={rule.id}
          className="flex items-start gap-3 rounded-lg border border-neutral-800 p-3"
        >
          <div className="min-w-0 flex-1">
            <p className="whitespace-pre-wrap text-sm text-neutral-200">
              {rule.text}
            </p>
            <span className="text-xs text-neutral-500">
              {rule.source === "feedback"
                ? tx("From the owner's edit")
                : tx("Added by hand")}
            </span>
            <ToggleRow
              checked={rule.active}
              onChange={(active) =>
                onChange(
                  rules.map((item) =>
                    item.id === rule.id ? { ...item, active } : item,
                  ),
                )
              }
              label={rule.active ? tx("Rule is on") : tx("Rule is off")}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              onChange(rules.filter((item) => item.id !== rule.id))
            }
            aria-label={tx("Delete rule: {text}", { text: rule.text })}
          >
            {tx("Delete")}
          </Button>
        </div>
      ))}
      {!rules.length && (
        <p className="text-sm text-neutral-500">{tx("No rules yet.")}</p>
      )}
      <div className="flex gap-2">
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          placeholder={tx("For example: do not use clickbait headlines")}
          aria-label={tx("New channel rule")}
        />
        <Button type="button" onClick={add} disabled={!text.trim()}>
          {tx("Add")}
        </Button>
      </div>
    </Card>
  );
}
