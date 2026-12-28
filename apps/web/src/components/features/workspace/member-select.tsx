'use client';

import { useEffect, type ComponentProps, type ComponentType } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Select } from '@/components/ui/primitives';
import { workspaceMembersApi } from '@/lib/api';
import { memberKeys } from '@/lib/query-keys';
import { useAuth } from '@/hooks/use-auth';
import { useUiText } from '@/i18n/ui-text';

/** The current user as the server fills them in, while their own row of the list is not known. */
export const SELF_MEMBER = 'self';

export function MemberSelect({
  value,
  onChange,
  onDefault,
  includeAll = false,
  defaultToCurrent = false,
  allowAssignOthers,
  disabled,
  unassignedLabel,
  selfLabel,
  control: Control = Select,
  ...labels
}: {
  value?: string | null;
  onChange: (value: string) => void;
  /** Takes the current member chosen by `defaultToCurrent`, for a form that must tell it from a choice by hand. */
  onDefault?: (value: string) => void;
  includeAll?: boolean;
  defaultToCurrent?: boolean;
  allowAssignOthers?: boolean;
  disabled?: boolean;
  unassignedLabel?: string;
  /** Offers `SELF_MEMBER` under this name until the list tells who the current user is. */
  selfLabel?: string;
  /** The select of the surrounding design. */
  control?: ComponentType<Omit<ComponentProps<typeof Select>, 'ref'>>;
  'aria-label'?: string;
}) {
  const tx = useUiText();
  const { workspace } = useAuth();
  const members = useQuery({
    queryKey: memberKeys.membersSelect(),
    queryFn: () => workspaceMembersApi.select(),
  });
  const current = members.data?.find((member) => member.isCurrentUser);
  const canAssignOthers = allowAssignOthers ??
    (workspace?.role === 'owner' || workspace?.role === 'admin');

  useEffect(() => {
    if (defaultToCurrent && !value && current?.id) (onDefault ?? onChange)(current.id);
  }, [current?.id, defaultToCurrent, onChange, onDefault, value]);

  return (
    <Control
      {...labels}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled || members.isLoading || !canAssignOthers}
    >
      {includeAll && <option value="">{tx("All")}</option>}
      {selfLabel && !current && <option value={SELF_MEMBER}>{selfLabel}</option>}
      {!includeAll && canAssignOthers && <option value="">{unassignedLabel ?? tx("Unassigned")}</option>}
      {members.data?.map((member) => (
        <option
          key={member.id}
          value={member.id}
          data-icon-url={member.avatarPresentation?.type === 'image' ? member.avatarPresentation.url : undefined}
          data-icon-emoji={member.avatarPresentation?.type === 'unicode' ? member.avatarPresentation.value : undefined}
          data-icon-fallback={member.user.name}
        >
          {member.user.name}
        </option>
      ))}
    </Control>
  );
}
