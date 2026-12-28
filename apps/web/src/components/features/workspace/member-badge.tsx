'use client';

import type { MemberSummary, WorkspaceMember } from '@/lib/api';
import { IconAvatar } from '@/components/icons/icon-avatar';
import { useUiText } from "@/i18n/ui-text";

export function MemberBadge({
  member,
  compact = false,
}: {
  member?: WorkspaceMember | MemberSummary | null;
  compact?: boolean;
}) {
  const tx = useUiText();
  if (!member) {
    return <span className="text-xs text-neutral-500">{tx("Unassigned")}</span>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-sm text-neutral-200">
      <IconAvatar icon={member.avatarPresentation} label={member.user.name} size="xs" />
      {!compact && <span className="truncate">{member.user.name}</span>}
    </span>
  );
}
