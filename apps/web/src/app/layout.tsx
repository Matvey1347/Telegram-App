import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { TelegramWebAppSdk } from '@/components/telegram/telegram-web-app-sdk';
import { DatabaseEnvironmentBadge } from '@/components/layout/database-environment-badge';
import { APP_LOCALE_COOKIE, normalizeAppLocale } from '@/i18n/types';
import { launchGuardScript } from '@/lib/last-page';
import './globals.css';

export const metadata: Metadata = {
  title: 'Nexeloq',
  description: 'Internal system for Telegram finance, ads and analytics',
  applicationName: 'Nexeloq',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Nexeloq',
  },
  icons: {
    icon: [{ url: '/brand/nexeloq-icon-v2-192.png', sizes: '192x192', type: 'image/png' }],
    shortcut: '/brand/nexeloq-icon-v2-192.png',
    apple: [{ url: '/brand/nexeloq-icon-v2-180.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  themeColor: '#0a0a0a',
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = normalizeAppLocale((await cookies()).get(APP_LOCALE_COOKIE)?.value);
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* Apply the saved desktop preference before the shell can paint. */}
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("nexeloq-sidebar-collapsed")==="true")document.documentElement.dataset.nexeloqSidebarCollapsed="true"}catch{}` }} />
        <script dangerouslySetInnerHTML={{ __html: launchGuardScript() }} />
        <TelegramWebAppSdk />
      </head>
      <body>
        {children}
        <DatabaseEnvironmentBadge />
      </body>
    </html>
  );
}
