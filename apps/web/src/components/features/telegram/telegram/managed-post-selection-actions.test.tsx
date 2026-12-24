import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { ManagedPostSelectionActions } from "./managed-post-selection-actions";

describe("uncertain Telegram publication", () => {
  it("does not offer bulk deletion when an uncertain failed post is selected", () => {
    renderWithProviders(
      <TestI18nProvider><ManagedPostSelectionActions
        channelId="channel" channelTitle="Channel" busy={false} onDelete={vi.fn()}
        posts={[{ id: "post", status: "FAILED", telegramRemoteStatus: "UNKNOWN" } as never]}
      /></TestI18nProvider>,
    );
    expect(screen.queryByRole("button", { name: /delete selected/i })).not.toBeInTheDocument();
    expect(screen.getByText(/check.*telegram/i)).toBeInTheDocument();
  });
});
