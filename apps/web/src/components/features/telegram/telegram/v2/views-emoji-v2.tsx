import { Eye } from "lucide-react";

/** The default views sign is drawn; a sign the user chose is shown as it is. */
export function ViewsEmojiV2({ value }: { value: string }) {
  // "👁" is stored with or without the emoji variation selector.
  return value.replace("\uFE0F", "") === "👁" ? (
    <Eye className="h-5 w-5" aria-hidden />
  ) : (
    value
  );
}
