import assert from "node:assert/strict";
import test from "node:test";
import { devBotWebhook } from "./dev-bot-webhook.mjs";

const env = { TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "777:AAA", TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: "123:BBB" };
const telegram = (url) => {
  const methods = [];
  return { methods, request: async (address) => {
    methods.push(address.split("/").at(-1));
    return { json: async () => ({ ok: true, result: methods.at(-1) === "getWebhookInfo" ? { url } : true }) };
  } };
};

test("only shows the webhook until asked to remove it, and never prints the token", async () => {
  const bot = telegram("https://api.example.com/api/hook");
  const shown = await devBotWebhook(env, bot);
  assert.match(shown, /go to api\.example\.com/u);
  assert.deepEqual(bot.methods, ["getWebhookInfo"]);
  const removed = await devBotWebhook(env, { ...bot, remove: true });
  assert.deepEqual(bot.methods.slice(1), ["getWebhookInfo", "deleteWebhook"]);
  assert.doesNotMatch(shown + removed, /AAA/u);
});

test("never touches the production bot", async () => {
  const bot = telegram("https://api.example.com/api/hook");
  await assert.rejects(devBotWebhook({ ...env, TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: "123:CCC" }, { ...bot, remove: true }), /nothing was changed/u);
  assert.deepEqual(bot.methods, []);
});
