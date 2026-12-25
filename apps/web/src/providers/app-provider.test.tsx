import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const providerMocks = vi.hoisted(() => ({
  tabIdentity: vi.fn(({ children }: { children: ReactNode }) => children),
  notificationNavigation: vi.fn(({ children }: { children: ReactNode }) => children),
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
vi.mock("./notification-navigation-coordinator", () => ({ NotificationNavigationCoordinator: providerMocks.notificationNavigation }));
vi.mock("@/hooks/use-app-pathname", () => ({ useAppPathname: () => "/login" }));
vi.mock("./tab-identity-provider", async () => {
  return { TabIdentityProvider: providerMocks.tabIdentity };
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
    vi.clearAllMocks();
  });

  it("keeps auth forms outside search-param provider boundaries", () => {
    const { container } = render(
      <AppProvider>
        <LoginProbe />
      </AppProvider>,
    );

    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "person@example.test" } });

    expect(screen.getByLabelText("Email")).toBe(email);
    expect(email).toHaveValue("person@example.test");
    expect(container.querySelector("main.nx-auth")).toBeInTheDocument();
    expect(providerMocks.tabIdentity).toHaveBeenCalledTimes(1);
    expect(providerMocks.tabIdentity.mock.calls[0]?.[0]).toEqual({ children: null });
    expect(providerMocks.notificationNavigation).not.toHaveBeenCalled();
  });
});
