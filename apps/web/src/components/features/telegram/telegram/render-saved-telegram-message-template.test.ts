import { QueryClient } from "@tanstack/react-query";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi, telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderSavedTelegramMessageTemplate, savedTelegramMessageTemplateSource } from "./render-saved-telegram-message-template";

const template = (bodyTemplate: string, id = "t1") => ({ id, title: "T", bodyTemplate } as TelegramChannelMessageTemplate);
const channel = (url: string) => ({ id: "c1", title: "Chan", products: [], inviteLinks: [{ id: "l", name: "l", url, isDefault: true }] });

afterEach(() => vi.restoreAllMocks());

describe("renderSavedTelegramMessageTemplate", () => {
  it("renders the current saved version by id, not the stale snapshot, list cache or item cache", async () => {
    const client = new QueryClient();
    const stale = template("See https://old.example");
    client.setQueryData(telegramMessageTemplateKeys.list(), [stale], { updatedAt: Date.now() });
    client.setQueryData(telegramMessageTemplateKeys.byId("t1"), stale, { updatedAt: Date.now() });
    const list = vi.spyOn(telegramChannelMessageTemplatesApi, "list");
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(template("See https://new.example"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    const text = await renderSavedTelegramMessageTemplate(client, stale);
    expect(text).toContain("https://new.example");
    expect(text).not.toContain("https://old.example");
    expect(list).not.toHaveBeenCalled(); // the shared list is capped at 100 and may be in flight
  });

  it("refetches cached channel/invite-link source instead of reusing a fresh-looking cache", async () => {
    const client = new QueryClient();
    const t = template("{channels}");
    client.setQueryData(savedTelegramMessageTemplateSource("t1").queryKey, { channels: [channel("https://old.link")] } as never, { updatedAt: Date.now() });
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(t);
    const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [channel("https://new.link")] } as never);
    await renderSavedTelegramMessageTemplate(client, t);
    expect(source).toHaveBeenCalledExactlyOnceWith({ templateId: "t1" });
    expect(client.getQueryData(savedTelegramMessageTemplateSource("t1").queryKey)).toMatchObject({ channels: [{ inviteLinks: [{ url: "https://new.link" }] }] });
  });

  it("fails instead of sending stale text when the template was deleted", async () => {
    const client = new QueryClient();
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockRejectedValue(new Error("404"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    await expect(renderSavedTelegramMessageTemplate(client, template("x"))).rejects.toThrow("404");
  });

  it("does not depend on whether the template is among the first 100 list rows", async () => {
    const client = new QueryClient();
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([]);
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(template("Old 101st", "t101"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    await expect(renderSavedTelegramMessageTemplate(client, template("snap", "t101"))).resolves.toContain("Old 101st");
  });

  it("does not share a pending prefetch that started before the link changed", async () => {
    const client = new QueryClient();
    const t = template("{channels}");
    let releaseOld!: () => void;
    const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source")
      .mockImplementationOnce(() => new Promise((resolve) => {
        releaseOld = () => resolve({ channels: [channel("https://old.link")] } as never);
      }))
      .mockResolvedValue({ channels: [channel("https://new.link")] } as never);
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(t);
    void client.prefetchQuery(savedTelegramMessageTemplateSource("t1")); // hover prefetch, still in flight
    await renderSavedTelegramMessageTemplate(client, t);
    releaseOld(); // the stale prefetch settles after the send was prepared
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(source).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(savedTelegramMessageTemplateSource("t1").queryKey)).toMatchObject({ channels: [{ inviteLinks: [{ url: "https://new.link" }] }] });
  });
});
