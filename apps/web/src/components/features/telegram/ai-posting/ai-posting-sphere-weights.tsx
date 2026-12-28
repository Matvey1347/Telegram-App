import { FormField } from "@/components/ui/primitives";
import { IntegerInput } from "@/components/ui/integer-input";
import type { AiPostingSphere } from "./ai-posting-content-model";
import { useUiText } from "@/i18n/ui-text";

export function AiPostingSphereWeights({ spheres, weights, onChange }: {
  spheres: AiPostingSphere[];
  weights: Record<string, number>;
  onChange: (weights: Record<string, number>) => void;
}) {
  const tx = useUiText();
  const roots = spheres.filter((sphere) => !sphere.parentId && sphere.name.trim());
  if (roots.length < 2) return null;
  return <details className="rounded-lg border border-neutral-800 p-3">
    <summary className="cursor-pointer text-sm font-medium">{tx("Balance of topic areas")}</summary>
    <p className="py-2 text-xs text-neutral-400">
      {tx("A weight sets how often a topic area appears. Weights 60 and 30 give a ratio of 2 to 1. When weights are in use, an empty field means 1 and 0 leaves the area out. Without positive weights the standard order applies.")}
    </p>
    <div className="grid gap-2 sm:grid-cols-2">
      {roots.map(({ id, name }) => <FormField key={id} label={name}>
        <IntegerInput min={0} max={100} value={weights[id] ?? ""}
          onChange={(event) => {
            const next = { ...weights };
            const value = Number(event.currentTarget.value);
            if (event.currentTarget.value === "") delete next[id];
            else if (Number.isInteger(value) && value >= 0 && value <= 100) next[id] = value;
            else return;
            onChange(next);
          }}
        />
      </FormField>)}
    </div>
  </details>;
}
