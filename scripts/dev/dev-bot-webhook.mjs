#!/usr/bin/env node
// Shows where Telegram sends the LOCAL dev bot's messages; `--remove` lets the local preview read them instead.
// The token is read from the env file and never printed or passed as an argument.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { localDevBotProblem } from "./dev-ai-posting-config.mjs";

export async function devBotWebhook(envFileContents, { remove = false, request = fetch, environment = {} } = {}) {
  const refuse = (reason) => { throw new Error(`Nothing was changed: ${reason}.`); };
  if (environment.NODE_ENV === "production" || Object.keys(environment).some((key) => key.startsWith("RAILWAY_"))) refuse("this is not a local machine");
  const problem = localDevBotProblem(envFileContents);
  if (problem) refuse(problem);
  const token = envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN.trim();
  const call = async (method) => {
    const answer = await request(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", signal: AbortSignal.timeout(15_000) })
      .then((response) => response.json(), () => null);
    if (!answer?.ok) throw new Error(`Telegram refused ${method}.`);
    return answer.result;
  };
  // The ids come from our own settings; the name comes from Telegram, so a mix-up in the settings is caught here.
  const name = (value) => String(value ?? "").trim().replace(/^@/u, "").toLowerCase();
  const expected = name(envFileContents.TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME), production = name(envFileContents.TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME);
  if (!expected || !production) refuse("both bot usernames must be set to tell the bots apart");
  const actual = name((await call("getMe")).username);
  if (actual !== expected || actual === production) refuse("Telegram says the LOCAL token belongs to another bot");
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
  devBotWebhook(parse(readFileSync(file)), { remove: process.argv.includes("--remove"), environment: process.env })
    .then(console.log, (error) => { console.error(error.message); process.exitCode = 1; });
}
