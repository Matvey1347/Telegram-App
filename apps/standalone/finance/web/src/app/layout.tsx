import { financeBrandIcon } from "@finance-web/lib/finance-brand-icon";
import { publicFinanceWebEnvironment } from "@finance-web/config/public-env";
import type { Metadata, Viewport } from "next";
import { TelegramWebAppSdk } from "@consumer-finance/web/components/telegram/telegram-web-app-sdk";
import { FinanceDatabaseEnvironmentBadge } from "@finance-web/components/finance-database-environment-badge";
import { ConsumerFinanceProvider } from "@consumer-finance/web/provider/consumer-finance-provider";
import "../groshly/style.css";
import "../groshly/assistant.css";
import "../groshly/finance-polish.css";
import "./globals.css";
import "./legal.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-base.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-sections.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-motion.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-updates.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-pricing.css";
import "@consumer-finance/web/components/app/consumer-finance-landing-polish.css";

const lightFavicon = `${financeBrandIcon("light")}?theme=light&v=2`;

export const metadata: Metadata = {
  title: "Groshly — особисті фінанси в Telegram і браузері",
  description:
    "Контролюйте рахунки, витрати, борги й аналітику в Groshly. Увійдіть або зареєструйтеся через Telegram.",
  applicationName: "Groshly",
  openGraph: {
    title: "Groshly — ваші гроші зрозуміло",
    description:
      "Рахунки, витрати, борги й аналітика в одному місці. Вхід через Telegram.",
    type: "website",
  },
  icons: {
    icon: lightFavicon,
    shortcut: lightFavicon,
    apple: publicFinanceWebEnvironment.isDevelopment ? lightFavicon : "/brand/groshly-icon-v2-180.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#f7f8f4",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="uk">
      <head>
        <TelegramWebAppSdk />
      </head>
      <body>
        <ConsumerFinanceProvider development={publicFinanceWebEnvironment.isDevelopment}>{children}</ConsumerFinanceProvider>
        <FinanceDatabaseEnvironmentBadge />
      </body>
    </html>
  );
}
