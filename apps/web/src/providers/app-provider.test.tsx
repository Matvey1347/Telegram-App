import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tabIdentitySuspension = vi.hoisted(() => ({
  promise: null as Promise<void> | null,
}));

vi.mock("./appearance-provider", () => ({ AppearanceProvider: passthrough }));
vi.mock("./i18n-provider", () => ({ I18nProvider: passthrough }));
vi.mock("./query-provider", () => ({ QueryProvider: passthrough }));
vi.mock("./notification-service-worker-provider", () => ({ NotificationServiceWorkerProvider: passthrough }));
vi.mock("./toast-provider", () => ({
  ToastProvider: passthrough,
  useAppToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock("./telegram-system-bot-import-conflict-provider", () => ({ TelegramSystemBotImportConflictProvider: passthrough }));
vi.mock("./workspace-jobs-provider", () => ({ WorkspaceJobsProvider: passthrough }));
vi.mock("./background-modal-provider", () => ({ BackgroundModalProvider: passthrough }));
vi.mock("./client-error-reporter", () => ({ ClientErrorReporter: passthrough }));
vi.mock("@/components/features/identity/auth/protected-route", () => ({ ProtectedRoute: passthrough }));
vi.mock("./notification-navigation-coordinator", () => ({ NotificationNavigationCoordinator: passthrough }));
vi.mock("./tab-identity-provider", async () => {
  const React = await import("react");
  return {
    TabIdentityProvider: ({ children }: { children: ReactNode }) => {
      if (tabIdentitySuspension.promise) throw tabIdentitySuspension.promise;
      return React.createElement(React.Fragment, null, children);
    },
  };
});

import { AppProvider } from "./app-provider";

function passthrough({ children }: { children: ReactNode }) {
  return children;
}

function LoginProbe() {
  const [email, setEmail] = useState("");
  return (
    <main className="nx-auth">
      <label htmlFor="login-email">Email</label>
      <input
        id="login-email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
    </main>
  );
}

describe("AppProvider Suspense boundary", () => {
  beforeEach(() => {
    tabIdentitySuspension.promise = null;
  });

  it("keeps the login input mounted after tab identity resolves", async () => {
    let resolveTabIdentity!: () => void;
    tabIdentitySuspension.promise = new Promise<void>((resolve) => {
      resolveTabIdentity = resolve;
    });
    render(
      <AppProvider>
        <LoginProbe />
      </AppProvider>,
    );

    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
    await act(async () => {
      tabIdentitySuspension.promise = null;
      resolveTabIdentity();
    });
    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "person@example.test" } });

    expect(screen.getByLabelText("Email")).toBe(email);
    expect(email).toHaveValue("person@example.test");
  });
});
