import type { NavigationAccess } from "@/components/layout/navigation-model";
import { sectionsV2 } from "@/components/layout/v2/sections-v2";
import Link from "@/components/navigation/link";
import { useI18n } from "@/providers/i18n-provider";

export function OperationLinks({ access }: { access: NavigationAccess }) {
  const { t } = useI18n();
  const { settings } = sectionsV2(access);
  if (!settings.length) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {settings.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium hover:underline">
          <Icon size={15} aria-hidden="true" />
          {t(label)}
        </Link>
      ))}
    </div>
  );
}
