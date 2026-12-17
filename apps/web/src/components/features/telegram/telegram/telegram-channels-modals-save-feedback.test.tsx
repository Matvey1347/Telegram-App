import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdAnalysisModal } from "./telegram-channels-analysis-modal";
import { ImportChannelModal } from "./telegram-channels-import-modal";
import { NetworkFormModal } from "./telegram-channels-networks-panel";
import { TelegramNetworkFormModal } from "./telegram-network-form-modal";

vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => null,
}));

const loader = () => document.querySelector('[data-modal-loader="true"]');

function view(ui: ReactElement) {
  return renderWithI18n(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

const channels = [
  { id: "c1", title: "One" },
  { id: "c2", title: "Two" },
] as never[];

describe("Telegram channels modals: one save UX", () => {
  it("import keeps the typed input after a failure and shows the loader only while pending", async () => {
    const onSubmit = vi.fn();
    function Host({ pending }: { pending: boolean }) {
      return (
        <ImportChannelModal
          open
          onClose={() => undefined}
          onSubmit={onSubmit}
          isSubmitting={pending}
        />
      );
    }
    const { rerender } = view(<Host pending={false} />);
    const input = screen.getByPlaceholderText(/@channel/);
    fireEvent.change(input, { target: { value: "@my_channel" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("@my_channel"));
    expect(input).toHaveValue("@my_channel");
    expect(loader()).toBeNull();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <Host pending />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(loader()).not.toBeNull();
    expect(screen.getByRole("button", { name: /import/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /cancel/i }).closest("[inert]")).not.toBeNull();
  });

  it("ad analysis shows the loader and disabled footer while saving", () => {
    view(
      <AdAnalysisModal
        open
        currencies={["USD"]}
        isSubmitting
        onClose={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(loader()).not.toBeNull();
    expect(screen.getByRole("button", { name: /save analysis/i })).toBeDisabled();
    expect(screen.queryByText("Saving...")).toBeNull();
  });

  it("network form (panel) keeps data and shows no loader when idle, loader when saving", () => {
    const props = {
      open: true,
      network: null,
      channels,
      onClose: () => undefined,
      onSubmit: () => undefined,
    };
    const { rerender } = view(
      <NetworkFormModal {...props} isSubmitting={false} />,
    );
    expect(loader()).toBeNull();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <NetworkFormModal {...props} isSubmitting />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(loader()).not.toBeNull();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
    expect(screen.queryByText("Saving...")).toBeNull();
  });

  it("network detail form shows the loader and disabled Save while saving", () => {
    function Host() {
      const [pending] = useState(true);
      return (
        <TelegramNetworkFormModal
          network={{ name: "N", channels: [{ id: "c1" }, { id: "c2" }] }}
          channels={[]}
          isSubmitting={pending}
          onClose={() => undefined}
          onSubmit={() => undefined}
        />
      );
    }
    view(<Host />);
    expect(loader()).not.toBeNull();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
    expect(screen.getByDisplayValue("N")).toBeInTheDocument();
  });
});
