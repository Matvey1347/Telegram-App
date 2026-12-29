import type { UiText } from "@/i18n/ui-text";
import { CRM_AUDIENCE_TAG_NAMES, type CrmTagSummary } from "@telegram-system/shared";
import type { CSSProperties } from "react";
import { Send, Tag } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useCrmSalesCopy } from "./crm-sales-copy";

const normalizeEmoji = (value: string) => value.replace(/\uFE0F/g, "");

export function isCrmContactTag(tag: CrmTagSummary) {
  return !tag.systemKey?.startsWith("CHANNEL:") && !tag.systemKey?.startsWith("NETWORK:");
}

export function isCrmLocalTag(tag: CrmTagSummary) {
  return !tag.systemKey && tag.assignmentMode === "MANUAL";
}

export function crmLocalTagName(name: string, tx: UiText = (text) => text) {
  if (name === CRM_AUDIENCE_TAG_NAMES[0]) return tx("External");
  if (name === CRM_AUDIENCE_TAG_NAMES[1]) return tx("Internal");
  return name;
}

export function crmTagColorStyle(tag: CrmTagSummary): CSSProperties {
  const color = tag.color ?? "#737373";
  return { borderColor: `${color}80`, backgroundColor: `${color}22`, color };
}

export function crmTagDisplayName(tag: Pick<CrmTagSummary, "name"> & { emojiPresentation?: CrmTagSummary["emojiPresentation"] }, tx?: UiText) {
  if (!tag.emojiPresentation || tag.emojiPresentation.type !== "unicode") {
    return crmLocalTagName(tag.name, tx);
  }
  const [firstToken, ...rest] = tag.name.trim().split(/\s+/);
  return normalizeEmoji(firstToken) === normalizeEmoji(tag.emojiPresentation.value)
    ? rest.join(" ") || tag.name
    : crmLocalTagName(tag.name, tx);
}

export function CrmTagIcon({ tag }: { tag?: Pick<CrmTagSummary, "name" | "color"> & { emojiPresentation?: CrmTagSummary["emojiPresentation"] } }) {
  if (!tag?.emojiPresentation) {
    return <Tag aria-hidden size={16} color={tag?.color ?? undefined} className="shrink-0" />;
  }
  return (
    <IconAvatar
      icon={tag.emojiPresentation}
      label={tag.name}
      size="xs"
      bordered={false}
      decorative
      className="!h-4 !w-4 !bg-transparent text-xs"
    />
  );
}

export function CrmTelegramFolderBadge({ tag }: { tag: CrmTagSummary }) {
  const t = useCrmSalesCopy();
  if (!tag.systemKey?.startsWith("TELEGRAM_FOLDER:")) return null;
  return <Send aria-label={t("crmClients.card.folder")} size={11} className="shrink-0 text-sky-400" />;
}
