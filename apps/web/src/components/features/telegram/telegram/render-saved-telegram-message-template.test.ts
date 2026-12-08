import { QueryClient } from "@tanstack/react-query";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi, telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderSavedTelegramMessageTemplate } from "./render-saved-telegram-message-template";

const template = (bodyTemplate: string) => ({ id: "t1", title: "T", bodyTemplate } as TelegramChannelMessageTemplate);

afterEach(() => vi.restoreAllMocks());

describe("renderSavedTelegramMessageTemplate", () => {
  it("renders the current saved version, not the stale list snapshot or a fresh-looking cache", async () => {
    const client = new QueryClient();
    const stale = template("See https://old.example");
    // The list cache is still within any staleTime and holds the old text.
    client.setQueryData(telegramMessageTemplateKeys.list(), [stale], { updatedAt: Date.now() });
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([template("See https://new.example")]);
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    const text = await renderSavedTelegramMessageTemplate(client, stale);
    expect(text).toContain("https://new.example");
    expect(text).not.toContain("https://old.example");
  });

  it("fails instead of sending the stale text when the template was deleted", async () => {
    const client = new QueryClient();
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([]);
    const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source");
    await expect(renderSavedTelegramMessageTemplate(client, template("x"))).rejects.toThrow("no longer exists");
    expect(source).not.toHaveBeenCalled();
  });

  it("propagates a list failure without falling back to the snapshot", async () => {
    const client = new QueryClient();
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockRejectedValue(new Error("offline"));
    await expect(renderSavedTelegramMessageTemplate(client, template("x"))).rejects.toThrow("offline");
  });
});
