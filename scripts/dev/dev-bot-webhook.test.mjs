import assert from "node:assert/strict";
import test from "node:test";
import { devBotWebhook } from "./dev-bot-webhook.mjs";

const env = {
  TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "777:AAA", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123:BBB", TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "777",
  TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: "42", TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: "@Dev_bot", TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "real_bot",
};
const telegram = (username = "dev_bot") => {
  const methods = [], results = { getMe: { username }, getWebhookInfo: { url: "https://api.example.com/api/hook" }, deleteWebhook: true };
  return { methods, request: async (address) => {
    methods.push(address.split("/").at(-1));
    return { json: async () => ({ ok: true, result: results[methods.at(-1)] }) };
  } };
};

test("only shows the webhook until asked to remove it, and never prints the token", async () => {
  const bot = telegram();
  const shown = await devBotWebhook(env, bot);
  assert.match(shown, /go to api\.example\.com/u);
  assert.deepEqual(bot.methods, ["getMe", "getWebhookInfo"]);
  const removed = await devBotWebhook(env, { ...bot, remove: true });
  assert.deepEqual(bot.methods.slice(2), ["getMe", "getWebhookInfo", "deleteWebhook"]);
  assert.doesNotMatch(shown + removed, /AAA/u);
});

const refused = {
  "the production token": { TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123:CCC" },
  "the production token on the list, with nothing to compare": { TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123:CCC", TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "123", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "" },
  "a mistyped production token": { TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "oops" },
  "an empty list of dev bots": { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "" },
  "a bot not on the list": { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "778" },
  "no owner": { TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: "" },
  "no production username": { TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "" },
};
for (const [name, change] of Object.entries(refused)) test(`does nothing with ${name}`, async () => {
  const bot = telegram();
  await assert.rejects(devBotWebhook({ ...env, ...change }, { ...bot, remove: true }), /Nothing was changed/u);
  assert.deepEqual(bot.methods, []);
});

test("stops when Telegram names another bot, whatever the settings say", async () => {
  const bot = telegram("real_bot");
  const mixed = { ...env, TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123:CCC", TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "123", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "124:BBB" };
  await assert.rejects(devBotWebhook(mixed, { ...bot, remove: true }), /another bot/u);
  await assert.rejects(devBotWebhook({ ...mixed, TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: "real_bot" }, { ...bot, remove: true }), /another bot/u);
  assert.deepEqual(bot.methods, ["getMe", "getMe"]);
});

test("does nothing on a server", async () => {
  const bot = telegram();
  for (const environment of [{ NODE_ENV: "production" }, { RAILWAY_ENVIRONMENT_NAME: "production" }])
    await assert.rejects(devBotWebhook(env, { ...bot, remove: true, environment }), /not a local machine/u);
  assert.deepEqual(bot.methods, []);
});
