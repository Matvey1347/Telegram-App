import type {
  TelegramBotApplicationType,
  TelegramBotRuntimeSummary,
} from "@telegram-system/shared";
import type { TelegramBot } from "@/lib/api";
import { runtimeStatusLabel, runtimeStatusTone } from "../bot-card-shell";

export const userName = (username?: string | null) =>
  username ? `@${username.replace(/^@/, "")}` : null;

export const botName = (bot: TelegramBot, runtime?: TelegramBotRuntimeSummary) =>
  runtime?.firstName || bot.label;

export const botAvatarUrl = (bot: TelegramBot, runtime?: TelegramBotRuntimeSummary) =>
  bot.applicationType !== "FINANCE"
    ? runtime?.avatarUrl
    : runtime?.environment === "LOCAL"
      ? "/brand/groshly-dev-icon.png"
      : "/brand/groshly-icon.png";

export const botPurpose = (type: TelegramBotApplicationType, ru: boolean) =>
  type === "FINANCE" ? "Groshly" : ru ? "доступ к каналам" : "channel access";

const tones = { success: "paid", warning: "waiting", danger: "error" } as const;
const statusText = {
  RUNNING: ["работает", "running"],
  STARTING: ["запускается", "starting"],
  ERROR: ["ошибка", "error"],
  STOPPED: ["выключен", "stopped"],
} as const;

export function botStatus(runtime: TelegramBotRuntimeSummary | undefined, ru: boolean) {
  if (!runtime)
    return { tone: "muted" as const, value: ru ? "не подключён" : "not connected" };
  return {
    tone: tones[runtimeStatusTone(runtime)],
    value: statusText[runtimeStatusLabel(runtime)][ru ? 0 : 1],
  };
}
