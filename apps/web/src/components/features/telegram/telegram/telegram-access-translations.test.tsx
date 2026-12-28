import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useUiText } from "@/i18n/ui-text";
import { I18nProvider } from "@/providers/i18n-provider";
import { useClassicMessageTemplateEditorLook } from "./message-template-editor-look";
import { TelegramChannelScopeSelector } from "./telegram-channel-scope-selector";
import { decisionText } from "./telegram-network-detail-presentation";
import { formatRole, roleTooltip } from "./telegram-source-channel-access-list";
import { useWindowText } from "./use-window-text";

function Copy() {
  const tx = useUiText();
  const { say } = useWindowText();
  const look = useClassicMessageTemplateEditorLook();
  return <>
    <p>{(["OWNER", "ADMIN", "MEMBER", "UNKNOWN"]).map((role) => formatRole(role, say)).join(", ")}</p>
    <p>{roleTooltip("MEMBER", "BOT", tx)}</p>
    <p>{tx(decisionText("good"))}</p>
    <p>{look.targetTotalHint("", "")}</p>
    <TelegramChannelScopeSelector mode="network" selectedNetworkId="" selectedChannelIds={[]} networks={[]} channels={[]}
      onModeChange={vi.fn()} onNetworkChange={vi.fn()} onChannelsChange={vi.fn()} />
  </>;
}

describe("Telegram accounts, networks and templates in the interface language", () => {
  it.each([
    ["ru", ["Владелец, Администратор, Участник, Неизвестно", "Участнику аналитика недоступна, если Telegram не выдал ему права администратора.",
      "Сеть работает хорошо. Можно масштабировать.", /фактическая сумма: .*цены каналов/, "Источник каналов", "Сеть", "Каналы"]],
    ["en", ["Owner, Admin, Member, Unknown", "Member access is not enough for analytics unless Telegram grants specific admin-level rights.",
      "Network performs well. Candidate for scaling.", /actual total: .*channel prices/, "Channel source", "Network", "Channels"]],
  ] as const)("translates roles, hints and the channel picker (%s)", (locale, texts) => {
    render(<I18nProvider initialLocale={locale}><Copy /></I18nProvider>);
    for (const text of texts) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });
});
