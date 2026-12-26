import assert from "node:assert/strict";
import test from "node:test";
import { DEV_BOT_ID } from "./dev-ai-posting-config.mjs";
import { devBotWebhook } from "./dev-bot-webhook.mjs";

const env = {
  TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: `${DEV_BOT_ID}:AAA`, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123:BBB", TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: DEV_BOT_ID,
  TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: "42", TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: "@Dev_bot", TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "real_bot",
};
const telegram = (username = "dev_bot", id = Number(DEV_BOT_ID)) => {
  const methods = [], results = { getMe: id && { id, username }, getWebhookInfo: { url: "https://api.example.com/api/hook" }, deleteWebhook: true };
  return { methods, request: async (address) => {
    methods.push(address.split("/").at(-1));
    return { json: async () => ({ ok: Boolean(results[methods.at(-1)]), result: results[methods.at(-1)] }) };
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

test("does nothing when the two bots are swapped as a whole: tokens, ids and names", async () => {
  const bot = telegram("real_bot", 123);
  const swapped = { ...env, TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123:BBB", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: `${DEV_BOT_ID}:AAA`, TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: "123",
    TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: "real_bot", TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: "dev_bot" };
  await assert.rejects(devBotWebhook(swapped, { ...bot, remove: true }), /not the token of the Nexeloq dev bot/u);
  assert.deepEqual(bot.methods, []);
});

test("changes nothing when Telegram names another bot or does not answer", async () => {
  for (const [bot, reason] of [[telegram("real_bot"), /another bot/u], [telegram("dev_bot", 123), /another bot/u], [telegram("dev_bot", 0), /refused getMe/u]]) {
    await assert.rejects(devBotWebhook(env, { ...bot, remove: true }), reason);
    assert.deepEqual(bot.methods, ["getMe"]);
  }
});

test("does nothing on a server", async () => {
  const bot = telegram();
  for (const environment of [{ NODE_ENV: "production" }, { RAILWAY_ENVIRONMENT_NAME: "production" }])
    await assert.rejects(devBotWebhook(env, { ...bot, remove: true, environment }), /not a local machine/u);
  assert.deepEqual(bot.methods, []);
});
