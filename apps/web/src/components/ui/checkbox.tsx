import type { ComponentProps } from "react";
import { Check } from "lucide-react";

export function Checkbox({ className = "", ...props }: Omit<ComponentProps<"input">, "type">) {
  return (
    <span className={`relative inline-grid size-5 shrink-0 place-items-center ${className}`}>
      <input {...props} type="checkbox"
        className="peer col-start-1 row-start-1 size-full cursor-pointer appearance-none rounded-md border border-neutral-500 bg-neutral-900 checked:border-blue-500 checked:bg-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 disabled:cursor-not-allowed disabled:opacity-50 forced-colors:appearance-auto"
      />
      <Check aria-hidden size={14} strokeWidth={3}
        className="pointer-events-none invisible col-start-1 row-start-1 text-white peer-checked:visible forced-colors:hidden"
      />
    </span>
  );
}
