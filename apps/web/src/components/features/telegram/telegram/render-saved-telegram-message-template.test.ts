import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderSavedTelegramMessageTemplate } from "./render-saved-telegram-message-template";

const template = (bodyTemplate: string, id = "t1") => ({ id, title: "T", bodyTemplate } as TelegramChannelMessageTemplate);

afterEach(() => vi.restoreAllMocks());

describe("renderSavedTelegramMessageTemplate", () => {
  it("renders the template read fresh by id, not the snapshot the UI holds", async () => {
    const list = vi.spyOn(telegramChannelMessageTemplatesApi, "list");
    const get = vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(template("See https://new.example"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    const text = await renderSavedTelegramMessageTemplate(template("See https://old.example"));
    expect(text).toContain("https://new.example");
    expect(text).not.toContain("https://old.example");
    expect(get).toHaveBeenCalledExactlyOnceWith("t1");
    expect(list).not.toHaveBeenCalled();
  });

  it("lets two parallel preparations of the same template both finish with fresh data", async () => {
    const get = vi.spyOn(telegramChannelMessageTemplatesApi, "get")
      .mockResolvedValueOnce(template("A https://v1.example"))
      .mockResolvedValueOnce(template("B https://v2.example"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    const [first, second] = await Promise.all([
      renderSavedTelegramMessageTemplate(template("x")),
      renderSavedTelegramMessageTemplate(template("x")),
    ]);
    expect(get).toHaveBeenCalledTimes(2);
    expect(first).toContain("v1.example");
    expect(second).toContain("v2.example");
  });

  it("works for a template outside the first 100 list rows (never consults the list)", async () => {
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([]);
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(template("101st", "t101"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    await expect(renderSavedTelegramMessageTemplate(template("snap", "t101"))).resolves.toContain("101st");
  });

  it("fails instead of sending stale text when the template was deleted or the read fails", async () => {
    vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockRejectedValue(new Error("404"));
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue({ channels: [] });
    await expect(renderSavedTelegramMessageTemplate(template("x"))).rejects.toThrow("404");
  });
});
