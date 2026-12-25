import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramMessageTemplateChannelSource } from "@telegram-system/shared";
import { TelegramChannelMessageTemplateOrder } from "./telegram-channel-message-template-order";
import { I18nProvider } from "@/providers/i18n-provider";

const appearance = vi.hoisted(() => ({ design: "classic" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: appearance.design, theme: "light" } }),
}));

const channel = (
  id: string,
  title: string,
): TelegramMessageTemplateChannelSource => ({
  id,
  title,
  description: null,
  username: null,
  photoUrl: null,
  tgStatUrl: null,
  emojiSource: "📣",
  subscribersCount: null,
  iconPresentation: null,
  networkGroups: [],
  defaultInviteLinkId: null,
  inviteLinks: [],
  products: [],
});

describe("TelegramChannelMessageTemplateOrder", () => {
  it("shows group icons and preserves the selected grouping mode", () => {
    const onGroupModeChange = vi.fn();
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[]}
        groupChannels={true}
        groupMode="NETWORK"
        groupLabels={{}}
        groupHeaderTemplate="{{group}}"
        onOrderChange={vi.fn()}
        onGroupChannelsChange={vi.fn()}
        onGroupModeChange={onGroupModeChange}
        onGroupLabelsChange={vi.fn()}
        onGroupHeaderTemplateChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Group channels by" }));
    expect(screen.getAllByText("🗂️").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("option", { name: /Custom name/ }));
    expect(onGroupModeChange).toHaveBeenCalledWith("CUSTOM");
  });
  it("moves channels and assigns a shared topic without changing the source list", () => {
    const onOrderChange = vi.fn();
    const onGroupChannelsChange = vi.fn();
    const onGroupModeChange = vi.fn();
    const onGroupLabelsChange = vi.fn();
    const onGroupHeaderTemplateChange = vi.fn();
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[channel("first", "First"), channel("second", "Second")]}
        groupChannels={true}
        groupMode="CUSTOM"
        groupLabels={{}}
        groupHeaderTemplate="{{group}} — {{count}} channels"
        onOrderChange={onOrderChange}
        onGroupChannelsChange={onGroupChannelsChange}
        onGroupModeChange={onGroupModeChange}
        onGroupLabelsChange={onGroupLabelsChange}
        onGroupHeaderTemplateChange={onGroupHeaderTemplateChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Move Second up" }));
    expect(onOrderChange).toHaveBeenCalledWith(["second", "first"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Group for First" }), {
      target: { value: "Business" },
    });
    expect(onGroupLabelsChange).toHaveBeenCalledWith({ first: "Business" });
    fireEvent.click(screen.getByRole("checkbox", { name: /Group channels/ }));
    expect(onGroupChannelsChange).toHaveBeenCalledWith(false);
  });

  it("shows editable groups from network names", () => {
    const onGroupLabelsChange = vi.fn();
    const business = channel("business", "Business channel");
    business.networkGroups = [{ name: "Business", emojiSource: "💼" }];
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[business]}
        groupChannels={true}
        groupMode="NETWORK"
        groupLabels={{}}
        groupHeaderTemplate="{{group}} — {{count}} channels"
        onOrderChange={vi.fn()}
        onGroupChannelsChange={vi.fn()}
        onGroupModeChange={vi.fn()}
        onGroupLabelsChange={onGroupLabelsChange}
        onGroupHeaderTemplateChange={vi.fn()}
      />,
    );

    expect(screen.getByText("💼")).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Group name for Business" }),
      {
        target: { value: "Commercial" },
      },
    );

    expect(onGroupLabelsChange).toHaveBeenCalledWith({
      business: "Commercial",
    });
  });

  it("moves an entire network group without splitting its channels", () => {
    const onOrderChange = vi.fn();
    const business = channel("business", "Business channel");
    const growth = channel("growth", "Growth channel");
    business.networkGroups = [{ name: "Business", emojiSource: "💼" }];
    growth.networkGroups = [{ name: "Growth", emojiSource: "📈" }];
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[business, growth]}
        groupChannels={true}
        groupMode="NETWORK"
        groupLabels={{}}
        groupHeaderTemplate="{{group}} — {{count}} saved channels"
        onOrderChange={onOrderChange}
        onGroupChannelsChange={vi.fn()}
        onGroupModeChange={vi.fn()}
        onGroupLabelsChange={vi.fn()}
        onGroupHeaderTemplateChange={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Move Business group down" }),
    );
    expect(onOrderChange).toHaveBeenCalledWith(["growth", "business"]);
  });

  it("keeps the saved group name independent of the interface language", () => {
    appearance.design = "v2";
    const onGroupLabelsChange = vi.fn();
    render(
      <I18nProvider initialLocale="ru">
        <TelegramChannelMessageTemplateOrder
          channels={[channel("first", "First")]}
          groupChannels={true}
          groupMode="CUSTOM"
          groupLabels={{}}
          groupHeaderTemplate=""
          onOrderChange={vi.fn()}
          onGroupChannelsChange={vi.fn()}
          onGroupModeChange={vi.fn()}
          onGroupLabelsChange={onGroupLabelsChange}
          onGroupHeaderTemplateChange={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(
      screen.getByPlaceholderText("{{group}} — каналов: {{count}}"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Группировать каналы по" }));
    fireEvent.click(screen.getByRole("option", { name: /Сеть/ }));
    expect(onGroupLabelsChange).toHaveBeenCalledWith({ first: "No network" });
    appearance.design = "classic";
  });

  it("keeps the classic hint right under its heading, outside the section spacing", () => {
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[channel("first", "First")]}
        groupChannels={false}
        groupMode="CUSTOM"
        groupLabels={{}}
        groupHeaderTemplate=""
        onOrderChange={vi.fn()}
        onGroupChannelsChange={vi.fn()}
        onGroupModeChange={vi.fn()}
        onGroupLabelsChange={vi.fn()}
        onGroupHeaderTemplateChange={vi.fn()}
      />,
    );

    // As siblings in the section, "space-y-3" pushes them 12px apart.
    const heading = screen.getByRole("heading", { name: "Channel order" });
    expect(heading.parentElement).not.toHaveClass("space-y-3");
    expect(heading.nextElementSibling).toHaveTextContent(/Move channels into the order/);
  });

  it("keeps picture icons of channels and networks square", () => {
    const picture = {
      type: "image" as const,
      id: "icon",
      url: "https://example.test/icon.png",
      name: "icon",
    };
    render(
      <TelegramChannelMessageTemplateOrder
        channels={[
          {
            ...channel("first", "First"),
            iconPresentation: picture,
            networkGroups: [
              { name: "Business", emojiSource: "💼", iconPresentation: picture },
            ],
          },
        ]}
        groupChannels={true}
        groupMode="NETWORK"
        groupLabels={{}}
        groupHeaderTemplate=""
        onOrderChange={vi.fn()}
        onGroupChannelsChange={vi.fn()}
        onGroupModeChange={vi.fn()}
        onGroupLabelsChange={vi.fn()}
        onGroupHeaderTemplateChange={vi.fn()}
      />,
    );

    const images = [...document.querySelectorAll("img")];
    expect(images).toHaveLength(2);
    for (const image of images)
      expect(image.closest("[class*='!h-5']")).toHaveClass("!rounded-none", "!bg-transparent");
  });
});
