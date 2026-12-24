import { financeBrandIcon as productBrandIcon } from "@consumer-finance/web/lib/finance-brand-icon";
import { publicFinanceWebEnvironment } from "@finance-web/config/public-env";

export function financeBrandIcon(theme: "light" | "dark") {
  return productBrandIcon(theme, publicFinanceWebEnvironment.isDevelopment);
}

export function financeMetadataIcons(theme: "light" | "dark") {
  const favicon = `${financeBrandIcon(theme)}?theme=${theme}&v=2`;
  const apple = publicFinanceWebEnvironment.isDevelopment
    ? "/brand/groshly-dev-apple-touch.png"
    : "/brand/groshly-apple-touch.png";
  return { icon: favicon, shortcut: favicon, apple: [{ url: apple, sizes: "180x180", type: "image/png" }] };
}
