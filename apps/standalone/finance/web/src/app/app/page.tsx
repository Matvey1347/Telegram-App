import { financeMetadataIcons } from "@finance-web/lib/finance-brand-icon";
import { FinanceRootApp } from "@finance-web/components/finance-root-app";

export const metadata = {
  title: "Groshly — особисті фінанси",
  icons: financeMetadataIcons("light"),
};

export default function FinanceApplicationPage() {
  return <FinanceRootApp />;
}
