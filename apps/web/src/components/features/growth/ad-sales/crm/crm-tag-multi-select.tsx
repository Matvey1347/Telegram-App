import type { CrmTagSummary } from "@telegram-system/shared";
import type { ReactNode } from "react";
import { MultiSelect } from "@/components/ui/primitives";
import { useCrmSalesCopy } from "./crm-sales-copy";
import {
  CrmTagIcon,
  CrmTelegramFolderBadge,
  crmTagDisplayName,
  crmTagColorStyle,
  isCrmContactTag,
} from "./crm-tag-presentation";
import { useUiText } from "@/i18n/ui-text";

export function CrmTagMultiSelect({
  tags,
  value,
  onChange,
  disabled,
  className,
  placeholder: placeholderProp,
  canCreateOption,
  createOptionLabel,
  onCreateOption,
  creatingOption,
  compactSelectedAfter,
}: {
  tags: CrmTagSummary[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  canCreateOption?: (name: string) => boolean;
  createOptionLabel?: (name: string) => ReactNode;
  onCreateOption?: (name: string) => void | Promise<void>;
  creatingOption?: boolean;
  /** Keep selected tag names readable instead of collapsing them into icons. */
  compactSelectedAfter?: number | null;
}) {
  const tx = useUiText();
  const placeholder = placeholderProp ?? tx("Select tags");
  const t = useCrmSalesCopy();
  return (
    <MultiSelect
      fitMenuContent
      frameLabel={placeholder}
      value={value}
      onChange={onChange}
      disabled={disabled}
      options={tags.filter(isCrmContactTag).map((tag) => ({
        value: tag.id,
        label: crmTagDisplayName(tag, tx),
        badgeClassName: "rounded-full border px-1.5 py-0.5",
        badgeStyle: crmTagColorStyle(tag),
        icon: (
          <span className="inline-flex items-center gap-1">
            <CrmTagIcon tag={tag} />
            <CrmTelegramFolderBadge tag={tag} />
          </span>
        ),
      }))}
      placeholder={placeholder}
      searchPlaceholder={t("crmClients.filters.searchTags")}
      canCreateOption={canCreateOption}
      createOptionLabel={createOptionLabel}
      onCreateOption={onCreateOption}
      allowEmptyCreate={Boolean(onCreateOption)}
      creatingOption={creatingOption}
      compactSelectedAfter={compactSelectedAfter}
      className={className}
    />
  );
}
