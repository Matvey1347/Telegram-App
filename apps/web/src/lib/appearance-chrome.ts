import { DEFAULT_APPEARANCE } from "./appearance";

const V2_CHROME = { light: "#ffffff", dark: "#0f1412" } as const;
type TelegramHeader = { headerColor?: string; isVersionAtLeast?: (version: string) => boolean; setHeaderColor?: (color: string) => void };

const META_ID = "nexeloq-v2-theme-color";
let classicTelegramColor: string | undefined;

function telegramApp() {
  const app = (window as { Telegram?: { WebApp?: TelegramHeader } }).Telegram?.WebApp;
  // Older clients accept only theme keys here, not colours.
  return app?.setHeaderColor && app.isVersionAtLeast?.("6.9") ? app : undefined;
}

/** Colours the browser bar and Telegram's header like the v2 page; the classic design gets back what it had. */
export function applyChromeColor(design = DEFAULT_APPEARANCE.design) {
  const own = document.getElementById(META_ID) as HTMLMetaElement | null;
  const telegram = telegramApp();
  if (design !== "v2") {
    own?.remove();
    if (classicTelegramColor) telegram?.setHeaderColor?.(classicTelegramColor);
    classicTelegramColor = undefined;
    return;
  }
  const color = V2_CHROME[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
  // Next.js rewrites its own tag on every navigation; browsers take the first one, so ours goes before it.
  const meta = own ?? document.createElement("meta");
  Object.assign(meta, { id: META_ID, name: "theme-color", content: color });
  if (!own) document.head.prepend(meta);
  if (telegram) classicTelegramColor ??= telegram.headerColor;
  telegram?.setHeaderColor?.(color);
}
