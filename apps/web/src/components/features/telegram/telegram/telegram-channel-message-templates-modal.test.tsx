import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TelegramChannelMessageTemplatesModal } from "./telegram-channel-message-templates-modal";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import {
  normalizeTelegramChannelMessageTemplateDraft,
  TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE,
} from "./telegram-channel-message-template-draft";
import { writeWorkspaceModalDraft } from "@/lib/workspace-modal-drafts";
import { renderWithI18n } from "@/test/render-with-i18n";
import { I18nProvider } from "@/providers/i18n-provider";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  source: vi.fn(),
  remove: vi.fn(),
  sendPostPreview: vi.fn(),
  pushToast: vi.fn(),
  design: "classic",
}));

vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: mocks.design, theme: "light" } }),
}));

vi.mock(
  "@/lib/features/telegram/telegram-channel-message-templates-api",
  () => ({
    telegramMessageTemplateKeys: {
      all: ["templates"],
      list: () => ["templates", "list"],
      source: (ids: string[]) => ["templates", "source", ...ids],
      savedSource: (id: string) => ["templates", "source", "saved", id],
    },
    telegramChannelMessageTemplatesApi: {
      list: mocks.list,
      source: mocks.source,
      remove: mocks.remove,
    },
  }),
);
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    telegramSystemBotApi: { sendPostPreview: mocks.sendPostPreview },
  };
});
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: mocks.pushToast }),
}));

const savedTemplate = {
  id: "template-1",
  title: "All Channels",
  iconId: null,
  iconPresentation: { type: "unicode", value: "🧾" },
  scopeMode: "CHANNELS",
  networkId: null,
  channelIds: ["channel-1"],
  bodyTemplate: "{{#channels}}{{title}}{{/channels}}",
  overrideInviteLinks: false,
  inviteLinkOverrides: {},
  excludedProductNames: [],
  priceRounding: "NEAREST_10",
  productNameOverrides: { "No auto-delete": "Без видалення" },
  bundleOfferEnabled: true,
  bundleDiscountPercent: 10,
  bundleBasePriceOverrides: {},
  createdAt: "2026-09-14T00:00:00.000Z",
  updatedAt: "2026-09-14T00:00:00.000Z",
};

function renderModal({
  channels = [],
  networks = [],
  russian = false,
}: {
  channels?: TelegramChannel[];
  networks?: TelegramChannelNetwork[];
  russian?: boolean;
} = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const modal = (
    <QueryClientProvider client={client}>
      <TelegramChannelMessageTemplatesModal
        channels={channels}
        networks={networks}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
  return russian
    ? render(<I18nProvider initialLocale="ru">{modal}</I18nProvider>)
    : renderWithI18n(modal);
}

async function openAllChannelsActions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", {
    name: "Template actions for All Channels",
  }));
  return within(screen.getByRole("menu"));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("selected-workspace-id", "workspace-1");
  Object.values(mocks).forEach((mock) => {
    if (typeof mock !== "string") mock.mockReset();
  });
  mocks.design = "classic";
  mocks.list.mockResolvedValue([savedTemplate]);
  mocks.source.mockResolvedValue({
    template: savedTemplate,
    channels: [
      {
        id: "channel-1",
        title: "Channel One",
        description: null,
        username: null,
        photoUrl: null,
        tgStatUrl: null,
        emojiSource: "📣",
        networkGroups: [],
        iconPresentation: null,
        defaultInviteLinkId: null,
        inviteLinks: [],
        products: [],
      },
    ],
  });
  mocks.sendPostPreview.mockResolvedValue({ success: true });
});

describe("TelegramChannelMessageTemplatesModal", () => {
  it("shows the standard pencil action for a local draft", async () => {
    writeWorkspaceModalDraft(
      localStorage,
      {
        namespace: TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE,
        workspaceId: "workspace-1",
        schemaVersion: 1,
        normalize: normalizeTelegramChannelMessageTemplateDraft,
      },
      {
        id: "draft-1",
        createdAt: "2026-09-15T10:00:00.000Z",
        updatedAt: "2026-09-15T10:00:00.000Z",
        schemaVersion: 1,
        form: {
          payload: {
            title: "Draft price list",
            iconId: null,
            scopeMode: "CHANNELS",
            networkId: null,
            channelIds: [],
            bodyTemplate: "{{#channels}}{{title}}{{/channels}}",
            overrideInviteLinks: false,
            inviteLinkOverrides: {},
          },
          savedTemplateId: null,
        },
        preview: { title: "Draft price list" },
      },
    );
    renderModal();

    const editDraft = await screen.findByRole("button", {
      name: /Continue draft/,
    });
    expect(editDraft).toHaveClass("bg-blue-600");

    await userEvent.click(editDraft);
    expect(
      screen.getByRole("button", { name: "Back to templates" }),
    ).toBeInTheDocument();
  });

  it("shows the template emoji and standard actions, including direct send", async () => {
    const user = userEvent.setup();
    renderModal();

    expect(await screen.findByText("🧾")).toBeInTheDocument();
    const actions = await openAllChannelsActions(user);
    expect(actions.getByRole("menuitem", { name: "Edit All Channels" })).toBeVisible();
    expect(actions.getByRole("menuitem", { name: "Delete All Channels" })).toBeVisible();

    await user.click(
      actions.getByRole("menuitem", {
        name: "Send All Channels to System Bot",
      }),
    );

    await waitFor(() =>
      expect(mocks.source).toHaveBeenCalledWith({ templateId: "template-1" }),
    );
    expect(mocks.sendPostPreview).toHaveBeenCalledWith(
      expect.objectContaining({ title: "All Channels", text: "Channel One" }),
    );
  });

  it("keeps only one template actions menu open", async () => {
    const user = userEvent.setup();
    mocks.list.mockResolvedValue([
      savedTemplate,
      { ...savedTemplate, id: "template-2", title: "Second template" },
    ]);
    renderModal();

    await user.click(
      await screen.findByRole("button", {
        name: "Template actions for All Channels",
      }),
    );
    expect(screen.getAllByRole("menu")).toHaveLength(1);

    await user.click(
      screen.getByRole("button", {
        name: "Template actions for Second template",
      }),
    );
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(
      screen.getByRole("menuitem", {
        name: "Send Second template to System Bot",
      }),
    ).toBeInTheDocument();
  });

  it("opens a duplicate as a new editable template", async () => {
    const user = userEvent.setup();
    renderModal();

    const actions = await openAllChannelsActions(user);
    await user.click(actions.getByRole("menuitem", { name: "Duplicate All Channels" }));

    expect(screen.getByDisplayValue("All Channels copy")).toBeVisible();
    expect(screen.getByRole("button", { name: "Back to templates" })).toBeVisible();
    expect(screen.queryByText("Draft saved automatically")).not.toBeInTheDocument();
  });

  it("shows only a preview skeleton and never creates a draft while editing a saved template", async () => {
    const user = userEvent.setup();
    mocks.source.mockReturnValue(new Promise(() => {}));
    renderModal({
      channels: [{ id: "channel-1", title: "Channel One" } as TelegramChannel],
    });

    const actions = await openAllChannelsActions(user);
    await user.click(actions.getByRole("menuitem", { name: "Edit All Channels" }));

    expect(
      screen.getByRole("status", { name: "Loading message template preview" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Back to templates" })).toBeVisible();
    expect(screen.queryByText("Changes are applied after saving")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Draft saved automatically"),
    ).not.toBeInTheDocument();
    expect(mocks.pushToast).not.toHaveBeenCalled();
    expect(
      localStorage.getItem(
        `${TELEGRAM_MESSAGE_TEMPLATE_DRAFT_NAMESPACE}:workspace-1`,
      ),
    ).toBeNull();
  });

  it("deletes a template in one click, with no confirmation dialog", async () => {
    const user = userEvent.setup();
    mocks.remove.mockResolvedValue({ success: true });
    renderModal();

    const actions = await openAllChannelsActions(user);
    await user.click(actions.getByRole("menuitem", { name: "Delete All Channels" }));

    await waitFor(() => expect(mocks.remove).toHaveBeenCalledOnce());
    expect(mocks.remove.mock.calls[0]?.[0]).toBe("template-1");
    expect(screen.queryByRole("dialog", { name: "Confirm deletion" })).toBeNull();
  });

  it("shows a network scope without its channels or the last update date", async () => {
    mocks.list.mockResolvedValue([
      { ...savedTemplate, scopeMode: "NETWORK", networkId: "network-1" },
    ]);
    renderModal({
      networks: [
        {
          id: "network-1",
          name: "Business",
          iconPresentation: { type: "unicode", value: "💼" },
          channels: [{ id: "channel-1", title: "Channel One", photoUrl: null }],
        } as TelegramChannelNetwork,
      ],
    });

    expect(await screen.findByText("Business network")).toBeVisible();
    expect(screen.queryByRole("button", { name: /template channels/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/updated/)).not.toBeInTheDocument();
  });

  it("keeps the channel list for a template without a network and hides the update date", async () => {
    mocks.list.mockResolvedValue([savedTemplate]);
    renderModal({
      channels: [{ id: "channel-1", title: "Channel One" } as TelegramChannel],
    });

    expect(await screen.findByText(savedTemplate.title ?? "")).toBeVisible();
    expect(screen.getByRole("button", { name: "Show 1 template channels" })).toBeVisible();
    expect(screen.queryByText(/updated/)).not.toBeInTheDocument();
  });

  it("speaks Russian in the editor tabs, with only the syntax hint left", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    renderModal({
      russian: true,
      channels: [{ id: "channel-1", title: "Channel One" } as TelegramChannel],
    });
    await user.click(await screen.findByText("All Channels"));

    for (const name of ["Текст", "Каналы", "О канале", "Просмотры", "Цены"])
      expect(screen.getByRole("tab", { name })).toBeVisible();
    expect(screen.getByText("Название (необязательно)")).toBeVisible();
    // The emoji button stands in the row of the name, without a label of its own.
    expect(screen.queryByText("Эмодзи")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Название (необязательно)" }).closest(".nx-icon-name-field")?.querySelector("button")).toBeVisible();
    expect(screen.getByText("Текст после списка")).toBeVisible();
    expect(screen.getByText(/\{\{total_subscribers\}\} — подписчики/)).toBeVisible();
    expect(screen.queryByText(/line breaks/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Каналы" }));
    expect(screen.getByText("Для кого")).toBeVisible();
    expect(screen.getByText("Пустая строка между каналами")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "О канале" }));
    expect(screen.getByText("Своя ссылка для каждого канала")).toBeVisible();
    expect(screen.queryByText(/public invite link/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Просмотры" }));
    expect(screen.getByText("Сумма просмотров")).toBeVisible();
    expect(screen.getByText("Округление")).toBeVisible();
    expect(screen.queryByText(/Show estimated totals/)).toBeNull();
    const emoji = screen.getByRole("button", { name: "Выбрать значок просмотров" });
    expect(emoji.closest("[class*='grid-cols-[auto_minmax(0,1fr)]']")).not.toBeNull();
  });

  it("draws the default views icon in the new design and keeps a chosen one", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    const { unmount } = renderModal({ russian: true });
    await user.click(await screen.findByText("All Channels"));
    await user.click(screen.getByRole("tab", { name: "Просмотры" }));
    const drawn = screen.getByRole("button", { name: "Выбрать значок просмотров" });
    expect(drawn.querySelector("svg.lucide-eye")).not.toBeNull();
    expect(drawn.textContent).toBe("");
    unmount();

    // A chosen Telegram emoji stays itself even when its fallback is the default eye.
    for (const [viewsEmoji, shown] of [["👀", "👀"], ["![👁](tg://emoji?id=5843474658870960603)", "👁"]]) {
      mocks.list.mockResolvedValue([{ ...savedTemplate, viewsEmoji }]);
      const view = renderModal({ russian: true });
      await user.click(await screen.findByText("All Channels"));
      await user.click(screen.getByRole("tab", { name: "Просмотры" }));
      const chosen = screen.getByRole("button", { name: "Выбрать значок просмотров" });
      expect(chosen.querySelector("svg")).toBeNull();
      expect(chosen).toHaveTextContent(shown);
      view.unmount();
    }
  });

  it("speaks Russian on the Prices tab and keeps only the variables hint", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    renderModal({
      russian: true,
      channels: [{ id: "channel-1", title: "Channel One" } as TelegramChannel],
    });
    await user.click(await screen.findByText("All Channels"));
    await user.click(screen.getByRole("tab", { name: "О канале" }));
    expect(screen.getByRole("switch", { name: "Ссылка TgStat" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "Название-ссылка" })).toBeVisible();
    expect(screen.queryByText(/Show TgStat only/)).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Цены" }));
    expect(screen.getByText("Валюта в сообщении")).toBeVisible();
    expect(screen.getByText("Форматы в сообщении")).toBeVisible();
    expect(screen.queryByText(/Uncheck a format|proportionally/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Предложение" }));
    expect(screen.getByText("Округление цен")).toBeVisible();
    expect(screen.getByText(/Подстановки: \{\{bundle_rows\}\}/)).toBeVisible();
    expect(screen.queryByText(/Internal CPM uses|Package totals|Applies only/)).toBeNull();
  });

  it("keeps the editor's Send and Save buttons in the window footer", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    renderModal({
      channels: [{ id: "channel-1", title: "Channel One" } as TelegramChannel],
    });

    await user.click(await screen.findByText("All Channels"));

    const footer = screen.getByRole("dialog").querySelector("footer");
    expect(footer).not.toBeNull();
    const buttons = within(footer as HTMLElement);
    expect(buttons.getByRole("button", { name: "Save template" })).toBeVisible();
    expect(buttons.getByRole("button", { name: "Send to System Bot" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Save template" })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Back to templates" }));
    expect(screen.getByRole("dialog").querySelector("footer")).toBeNull();
  });
  it("speaks Russian in the list and its menu", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    mocks.list.mockResolvedValue([
      { ...savedTemplate, channelIds: ["channel-1", "channel-2", "channel-3"] },
    ]);
    renderModal({
      russian: true,
      channels: ["channel-1", "channel-2", "channel-3"].map(
        (id) => ({ id, title: id }) as TelegramChannel,
      ),
    });

    expect(await screen.findByText("3 канала")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Показать каналы шаблона: 3" }),
    );
    expect(screen.getByRole("menu")).toHaveTextContent("channel-2");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Сохранённые сообщения" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Новый шаблон" })).toBeVisible();
    expect(screen.getByText("Сохранённые шаблоны")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Действия с шаблоном «All Channels»" }),
    );
    expect(screen.getByRole("menu")).toHaveTextContent(
      "Отправить в бот Изменить Создать копию Удалить",
    );
  });

  it("shows a template as one line: plain emoji, name, scope and a vertical menu", async () => {
    mocks.design = "v2";
    renderModal();

    const emoji = await screen.findByText("🧾");
    expect(emoji.className).not.toMatch(/bg-neutral|border/);
    const row = emoji.closest("[data-template-row]");
    expect(row).toHaveTextContent("🧾All Channels0 channels");
    expect(
      screen
        .getByRole("button", { name: "Template actions for All Channels" })
        .querySelector("svg.lucide-ellipsis-vertical"),
    ).not.toBeNull();
    expect(screen.queryByText(/Create reusable Telegram channel lists/)).toBeNull();
  });

  it("lists templates one under another in a narrow window and gives the editor the wide one", async () => {
    mocks.design = "v2";
    const user = userEvent.setup();
    renderModal();
    const row = (await screen.findByText("All Channels")).closest("[data-template-row]")!;
    expect(row.parentElement!.className).not.toMatch(/grid-cols/);
    const panel = () => document.body.innerHTML;
    expect(panel()).toContain("min(560px");
    await user.click(screen.getByText("All Channels"));
    await waitFor(() => expect(panel()).toContain("min(1280px"));
  });

  it("lets a long network name shrink instead of the template name", async () => {
    mocks.design = "v2";
    mocks.list.mockResolvedValue([
      { ...savedTemplate, scopeMode: "NETWORK", networkId: "network-1" },
    ]);
    renderModal({
      networks: [
        { id: "network-1", name: "A very long network name", channels: [] } as unknown as TelegramChannelNetwork,
      ],
    });

    const scope = (await screen.findByText("A very long network name network"))
      .closest("[data-template-scope]");
    expect(scope).toHaveClass("min-w-0", "max-w-[45%]");
    expect(scope).not.toHaveClass("shrink-0");
  });

  it("speaks Russian in the classic window too and keeps its layout", async () => {
    const user = userEvent.setup();
    renderModal({ russian: true });

    expect(await screen.findByText(/Собирайте списки каналов/)).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Сохранённые сообщения" })).toBeVisible();
    const trigger = await screen.findByRole("button", { name: "Действия с шаблоном «All Channels»" });
    expect(trigger.querySelector("svg.lucide-ellipsis-vertical")).toBeNull();
    await user.click(screen.getByText("All Channels"));
    expect(screen.getByRole("dialog").querySelector("footer")).toBeNull();
    expect(screen.getByRole("button", { name: "Сохранить шаблон" })).toBeVisible();
    // The long hints stay where they were.
    expect(screen.getByText(/отступ перед первым каналом/)).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "О канале" }));
    expect(screen.getByText(/публичная ссылка-приглашение каждого канала/)).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Цены" }));
    expect(screen.getByText(/Снимите отметку с формата/)).toBeVisible();
    expect(screen.getByText(/фактическая сумма/)).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Предложение" }));
    expect(screen.getByText(/Сумма пакета считается сама/)).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Просмотры" }));
    expect(screen.getByText(/Показать под списком каналов ожидаемую сумму/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Выбрать значок просмотров" }).closest(".sm\\:grid-cols-2"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Выбрать значок просмотров" })).toHaveTextContent("👁");
  });
});
