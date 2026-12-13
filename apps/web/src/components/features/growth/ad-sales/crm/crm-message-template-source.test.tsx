import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { afterEach, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { CrmMessageTemplatePicker } from "./crm-message-template-picker";

afterEach(() => vi.restoreAllMocks());

const saved = {
  id: "saved",
  title: "Saved reply",
  bodyTemplate: "Welcome!",
  iconPresentation: { type: "unicode", value: "💬" },
} as TelegramChannelMessageTemplate;

function setup() {
  vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([saved]);
  const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source")
    .mockResolvedValue({ template: { ...saved, bodyTemplate: "Fresh link" }, channels: [] });
  const insert = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <CrmMessageTemplatePicker text="First /" token="" onInsert={insert} />
  </QueryClientProvider>);
  return { source, insert };
}

it("reads nothing but the list while the picker is shown, hovered or focused", async () => {
  const { source } = setup();
  const choice = await screen.findByRole("button", { name: "Saved reply" });
  fireEvent.pointerEnter(choice);
  fireEvent.focus(choice);
  expect(source).not.toHaveBeenCalled();
});

it("inserts the freshly read template when selected", async () => {
  const { source, insert } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "Saved reply" }));
  await waitFor(() => expect(insert).toHaveBeenCalledExactlyOnceWith("First /", "First Fresh link"));
  expect(source).toHaveBeenCalledExactlyOnceWith({ templateId: "saved" });
});
