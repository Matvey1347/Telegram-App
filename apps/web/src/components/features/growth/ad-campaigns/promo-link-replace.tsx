"use client";

import { useState } from "react";
import { Link2, Undo2 } from "lucide-react";
import {
  normalizeReplacementLink,
  replaceAllLinksInPost,
} from "@telegram-system/shared";
import { Button, FormField, Input } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { ReusablePromoPost } from "./promo-invite-template";

type Notice =
  | { kind: "invalid" | "none" }
  | { kind: "replaced"; count: number; previous: ReusablePromoPost };

/** One new link replaces every link of the promo post (text, entities, buttons). */
export function PromoLinkReplace({
  post,
  onChange,
}: {
  post: ReusablePromoPost;
  onChange: (post: ReusablePromoPost) => void;
}) {
  const i18n = useOptionalI18n();
  const copy = (
    key:
      | "label"
      | "placeholder"
      | "replace"
      | "undo"
      | "invalid"
      | "none",
    fallback: string,
  ) => i18n?.t(`ads.promo_link_${key}`) ?? fallback;
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);

  const replace = () => {
    const link = normalizeReplacementLink(value);
    if (!link) return setNotice({ kind: "invalid" });
    const result = replaceAllLinksInPost(post, link);
    if (!result.replacedCount) return setNotice({ kind: "none" });
    onChange(result.post);
    setNotice({
      kind: "replaced",
      count: result.replacedCount,
      previous: post,
    });
  };

  const message =
    notice?.kind === "invalid"
      ? copy("invalid", "Enter a valid http(s) link.")
      : notice?.kind === "none"
        ? copy("none", "The post has no links to replace.")
        : notice?.kind === "replaced"
          ? (i18n?.t("ads.promo_link_replaced", { count: notice.count }) ??
            `Replaced links: ${notice.count}. Every link of the post now points to the new one.`)
          : null;

  return (
    <div className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950/50 p-3">
      <FormField label={copy("label", "New link")}>
        <Input
          value={value}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={copy("placeholder", "https://t.me/+invite")}
          onChange={(event) => {
            setValue(event.target.value);
            if (notice?.kind !== "replaced") setNotice(null);
          }}
        />
      </FormField>
      <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
        <Button
          type="button"
          variant="secondary"
          className="w-full sm:w-auto"
          disabled={!value.trim()}
          onClick={replace}
        >
          <Link2 size={15} /> {copy("replace", "Replace link")}
        </Button>
        {notice?.kind === "replaced" ? (
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => {
              onChange(notice.previous);
              setNotice(null);
            }}
          >
            <Undo2 size={15} /> {copy("undo", "Undo")}
          </Button>
        ) : null}
      </div>
      {message ? (
        <p
          role="status"
          className={`text-xs ${notice?.kind === "replaced" ? "text-emerald-300" : "text-amber-300"}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
