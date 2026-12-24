import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramUserAccount } from "@/lib/api";
import { TelegramMtprotoAccountCard } from "./telegram-mtproto-account-card";

vi.mock("./telegram-crm-account-capabilities", () => ({
  TelegramCrmAccountCapabilitiesModal: ({ open }: { open: boolean }) =>
    open ? <div role="dialog">Capability settings</div> : null,
}));

const account: TelegramUserAccount = {
  id: "account-1",
  label: "Publishing account",
  apiId: "1",
  username: "publisher",
  isPremium: false,
  captionLengthMax: 1024,
  messageLengthMax: 4096,
  crmSyncEnabled: true,
  crmSendEnabled: false,
  mtprotoPublishingEnabled: true,
  status: "connected",
  isActive: true,
};

describe("TelegramMtprotoAccountCard capabilities", () => {
  it("hides management actions when access is denied", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramMtprotoAccountCard
          account={{ ...account, status: "pending" }}
          canManage={false}
          isStartingLogin={false}
          onStartLogin={vi.fn()}
          onRefreshQr={vi.fn()}
          onEnterCode={vi.fn()}
          onPassword={vi.fn()}
          onSynchronize={vi.fn()}
          onSync={vi.fn()}
          onDelete={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "Start login" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Actions for @publisher" }),
    ).toBeNull();
  });
  it("shows active account roles and opens their settings from the card menu", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramMtprotoAccountCard
          account={account}
          canManage
          isStartingLogin={false}
          onStartLogin={vi.fn()}
          onRefreshQr={vi.fn()}
          onEnterCode={vi.fn()}
          onPassword={vi.fn()}
          onSynchronize={vi.fn()}
          onSync={vi.fn()}
          onDelete={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Publishing")).toBeInTheDocument();
    expect(screen.queryByText("CRM sync")).toBeNull();
    expect(screen.queryByText("CRM sender")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for @publisher" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));

    expect(screen.getByRole("dialog")).toHaveTextContent("Capability settings");
  });

  it("offers account synchronization as a profile refresh action", () => {
    const onSynchronize = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramMtprotoAccountCard
          account={account}
          canManage
          isStartingLogin={false}
          onStartLogin={vi.fn()}
          onRefreshQr={vi.fn()}
          onEnterCode={vi.fn()}
          onPassword={vi.fn()}
          onSynchronize={onSynchronize}
          onSync={vi.fn()}
          onDelete={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for @publisher" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Synchronize account" }),
    );

    expect(onSynchronize).toHaveBeenCalledOnce();
    expect(screen.queryByText("Check account")).toBeNull();
  });

  it("makes QR recovery the primary action for an expired session", () => {
    const onRefreshQr = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramMtprotoAccountCard
          account={{
            ...account,
            status: "error",
            lastErrorMessage:
              "The connected Telegram account session is no longer valid. Reconnect the account and retry.",
          }}
          canManage
          isStartingLogin={false}
          onStartLogin={vi.fn()}
          onRefreshQr={onRefreshQr}
          onEnterCode={vi.fn()}
          onPassword={vi.fn()}
          onSynchronize={vi.fn()}
          onSync={vi.fn()}
          onDelete={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Reconnect via QR" }));
    expect(onRefreshQr).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Start login" })).toBeNull();
  });
});
