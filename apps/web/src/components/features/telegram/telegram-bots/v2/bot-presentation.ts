import type { TelegramBotRuntimeSummary } from "@telegram-system/shared";
import type { TelegramBot } from "@/lib/api";
import { SYSTEM_BRAND } from "@/lib/app-brand";

/** The Nexeloq mark without a tile behind it. */
export const nexeloqMark = SYSTEM_BRAND.v2Mark;

/** Transparent files: the plain ones carry a white tile that shows in the dark theme. */
export const groshlyMark = "/brand/groshly-icon-transparent.png";

export const groshlyAvatarUrl = (environment?: string) =>
  environment === "LOCAL" ? "/brand/groshly-dev-icon-transparent.png" : groshlyMark;

export const userName = (username?: string | null) =>
  username ? `@${username.replace(/^@/, "")}` : null;

export const botName = (bot: TelegramBot, runtime?: TelegramBotRuntimeSummary) =>
  runtime?.firstName || bot.label;

export const botAvatarUrl = (bot: TelegramBot, runtime?: TelegramBotRuntimeSummary) =>
  bot.applicationType === "FINANCE" ? groshlyAvatarUrl(runtime?.environment) : runtime?.avatarUrl;
