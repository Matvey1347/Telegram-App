import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { renderSavedTelegramMessageTemplate } from "./render-saved-telegram-message-template";

const template = (bodyTemplate: string, id = "t1") => ({ id, title: "T", bodyTemplate } as TelegramChannelMessageTemplate);
const answer = (bodyTemplate: string, id = "t1") => ({ template: template(bodyTemplate, id), channels: [] });

afterEach(() => vi.restoreAllMocks());

describe("renderSavedTelegramMessageTemplate", () => {
  it("renders the version the server returned, not the snapshot the UI holds, in one request", async () => {
    const list = vi.spyOn(telegramChannelMessageTemplatesApi, "list");
    const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue(answer("See https://new.example"));
    const text = await renderSavedTelegramMessageTemplate(template("See https://old.example"));
    expect(text).toContain("https://new.example");
    expect(text).not.toContain("https://old.example");
    expect(source).toHaveBeenCalledExactlyOnceWith({ templateId: "t1" });
    expect(list).not.toHaveBeenCalled();
  });

  it("uses the template version that came with its own source when it is edited between two sends", async () => {
    vi.spyOn(telegramChannelMessageTemplatesApi, "source")
      .mockResolvedValueOnce(answer("Join https://v1.example"))
      .mockResolvedValueOnce(answer("Join https://v2.example"));
    const [first, second] = await Promise.all([
      renderSavedTelegramMessageTemplate(template("x")),
      renderSavedTelegramMessageTemplate(template("x")),
    ]);
    expect(first).toContain("v1.example");
    expect(second).toContain("v2.example");
  });

  it("works for a template outside the first 100 list rows", async () => {
    vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([]);
    vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockResolvedValue(answer("101st", "t101"));
    await expect(renderSavedTelegramMessageTemplate(template("snap", "t101"))).resolves.toContain("101st");
  });

  it("fails instead of sending stale text when the read fails or the answer has no template", async () => {
    const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockRejectedValue(new Error("404"));
    await expect(renderSavedTelegramMessageTemplate(template("x"))).rejects.toThrow("404");
    source.mockResolvedValue({ channels: [] });
    await expect(renderSavedTelegramMessageTemplate(template("x"))).rejects.toThrow("missing");
  });
});
