#!/usr/bin/env node
// Shows where Telegram sends the LOCAL dev bot's messages; `--remove` lets the local preview read them instead.
// The token is read from the env file and never printed or passed as an argument.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { localSystemBotEnvironment } from "./dev-ai-posting-config.mjs";

export async function devBotWebhook(envFileContents, { remove = false, request = fetch } = {}) {
  // Empty when there is no dev bot or its token is really the production bot's.
  const token = localSystemBotEnvironment(envFileContents).TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN;
  if (!token) throw new Error("No separate LOCAL dev bot in the env file; nothing was changed.");
  const call = async (method) => {
    const answer = await request(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", signal: AbortSignal.timeout(15_000) })
      .then((response) => response.json(), () => null);
    if (!answer?.ok) throw new Error(`Telegram refused ${method}.`);
    return answer.result;
  };
  const { url } = await call("getWebhookInfo");
  if (!url) return "The dev bot has no webhook: the local preview can read its messages.";
  const { host } = new URL(url);
  if (!remove) return `The dev bot's messages go to ${host}. Run again with --remove to read them in the local preview.`;
  await call("deleteWebhook");
  return `Removed the dev bot's webhook at ${host}.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parse } = createRequire(new URL("../../apps/api/package.json", import.meta.url))("dotenv");
  const file = process.env.NEXELOQ_LOCAL_ENV_FILE || ".env";
  devBotWebhook(parse(readFileSync(file)), { remove: process.argv.includes("--remove") })
    .then(console.log, (error) => { console.error(error.message); process.exitCode = 1; });
}
