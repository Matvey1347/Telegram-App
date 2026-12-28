import { currencyLabel } from "@/lib/features/finance/currency-label";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { Account } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

export function AccountPreview({ account, fallback }: { account?: Account | null; fallback?: string }) {
  const tx = useUiText();
  const member = account?.assignedMember;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <IconAvatar icon={account?.iconPresentation} label={account?.currency || account?.name || "A"} size="sm" />
      <div className="min-w-0">
        <div className="truncate font-medium text-white">{account?.name || fallback || tx("Account")}</div>
        <div className="flex items-center gap-1.5 truncate text-xs text-neutral-500">
          {member ? <IconAvatar icon={member.avatarPresentation} label={member.user.name} size="xs" /> : null}
          <span className="truncate">{member?.user.name || currencyLabel(account?.currency) || tx("Unassigned")}</span>
        </div>
      </div>
    </div>
  );
}
