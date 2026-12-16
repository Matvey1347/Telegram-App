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

type Replaced = {
  count: number;
  previous: ReusablePromoPost;
  result: ReusablePromoPost;
};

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
  const [error, setError] = useState<"invalid" | "none" | null>(null);
  const [replaced, setReplaced] = useState<Replaced | null>(null);
  // Undo is offered only while the post is exactly what the replacement produced.
  const canUndo = replaced !== null && replaced.result === post;

  const replace = () => {
    const link = normalizeReplacementLink(value);
    if (!link) return setError("invalid");
    const result = replaceAllLinksInPost(post, link);
    if (!result.replacedCount) return setError("none");
    setError(null);
    onChange(result.post);
    setReplaced({
      count: result.replacedCount,
      previous: post,
      result: result.post,
    });
  };

  const message = error
    ? error === "invalid"
      ? copy("invalid", "Enter a valid http(s) link.")
      : copy("none", "The post has no links to replace.")
    : canUndo && replaced
      ? (i18n?.t("ads.promo_link_replaced", { count: replaced.count }) ??
        `Replaced links: ${replaced.count}. Every link of the post now points to the new one.`)
      : null;

  return (
    <div className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950/50 p-3">
      <FormField label={copy("label", "New link")}>
        <Input
          value={value}
          aria-label={copy("label", "New link")}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={copy("placeholder", "https://t.me/+invite")}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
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
        {canUndo && replaced ? (
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => {
              onChange(replaced.previous);
              setReplaced(null);
            }}
          >
            <Undo2 size={15} /> {copy("undo", "Undo")}
          </Button>
        ) : null}
      </div>
      {message ? (
        <p
          role="status"
          className={`text-xs ${error ? "text-amber-300" : "text-emerald-300"}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
