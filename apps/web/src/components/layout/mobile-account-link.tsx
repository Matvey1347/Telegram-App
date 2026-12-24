"use client";

import Link from "@/components/navigation/link";
import type { AccountShell } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useI18n } from "@/providers/i18n-provider";

/** Account shortcut for the mobile header (the desktop sidebar has its own profile card). */
export function MobileAccountLink({ account }: { account?: AccountShell }) {
  const { t } = useI18n();
  return (
    <Link
      href="/account"
      aria-label={t("navigation.myProfile")}
      title={t("navigation.myProfile")}
      className="flex size-8 shrink-0 items-center justify-center rounded-full lg:hidden"
    >
      <IconAvatar
        icon={account?.avatarPresentation}
        label={account?.name || account?.email || t("navigation.user")}
        bordered={false}
        size="sm"
        className="!rounded-full"
      />
    </Link>
  );
}
