import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TelegramChannelMessageTemplate, TelegramMessageTemplateSourceResponse } from "@telegram-system/shared";
import { afterEach, expect, it, vi } from "vitest";
import { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { CrmMessageTemplatePicker } from "./crm-message-template-picker";

afterEach(() => vi.restoreAllMocks());

it("shares an in-flight prefetch for the first insert and refetches the source for the next one", async () => {
  const template = {
    id: "saved",
    title: "Saved reply",
    bodyTemplate: "Welcome!",
    iconPresentation: { type: "unicode", value: "💬" },
  } as TelegramChannelMessageTemplate;
  vi.spyOn(telegramChannelMessageTemplatesApi, "list").mockResolvedValue([template]);
  vi.spyOn(telegramChannelMessageTemplatesApi, "get").mockResolvedValue(template);
  let resolveSource!: (value: TelegramMessageTemplateSourceResponse) => void;
  const source = vi.spyOn(telegramChannelMessageTemplatesApi, "source").mockImplementationOnce(
    () => new Promise((resolve) => { resolveSource = resolve; }),
  ).mockResolvedValue({ channels: [] });
  const client = new QueryClient();
  const insert = vi.fn();
  const view = (text: string) => <QueryClientProvider client={client}>
    <CrmMessageTemplatePicker text={text} token="" onInsert={insert} />
  </QueryClientProvider>;
  const { rerender } = render(view("First /"));
  const choice = await screen.findByRole("button", { name: "Saved reply" });
  await waitFor(() => expect(source).toHaveBeenCalledExactlyOnceWith({ templateId: "saved" }));
  expect(choice.querySelector('[aria-hidden] span')).toHaveClass("!bg-transparent");
  fireEvent.click(choice);
  rerender(view("Changed /"));
  resolveSource({ channels: [] });
  await waitFor(() => expect(insert).toHaveBeenCalledExactlyOnceWith("First /", "First Welcome!"));
  fireEvent.click(choice);
  await waitFor(() => expect(insert).toHaveBeenLastCalledWith("Changed /", "Changed Welcome!"));
  // Each insert re-reads the source, so a changed invite link is never served from the prefetch cache.
  expect(source).toHaveBeenCalledTimes(2);
});
