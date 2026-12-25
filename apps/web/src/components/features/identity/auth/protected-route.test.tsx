import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ProtectedRoute } from "@/components/features/identity/auth/protected-route";
import { isLeavingForLogin, leaveForLogin, LOGIN_LOAD_TIMEOUT_MS } from "@/lib/features/identity/auth";
import { renderWithProviders } from "@/test/render-with-providers";
import { createNavigationMocks } from "@/test/router-mocks";

const navigationMocks = createNavigationMocks();
const useAuthMock = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
  useRouter: () => navigationMocks,
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => useAuthMock(),
}));

const { usePathname } = await import("next/navigation");

describe("ProtectedRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, "", "/");
  });

  it.each(["/login", "/register"])(
    "renders %s immediately while the local session is still unresolved",
    (pathname) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      window.history.replaceState({}, "", pathname);
      useAuthMock.mockReturnValue({
        token: null,
        isTokenReady: false,
        isAuthResolved: false,
        isLoading: true,
        isAuthenticated: false,
        error: null,
      });

      renderWithProviders(
        <ProtectedRoute>
          <div>Public auth page</div>
        </ProtectedRoute>,
      );

      expect(screen.getByText("Public auth page")).toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    },
  );

  it("keeps the protected loader while a protected route session is unresolved", () => {
    vi.mocked(usePathname).mockReturnValue("/settings");
    window.history.replaceState({}, "", "/settings");
    useAuthMock.mockReturnValue({
      token: null,
      isTokenReady: false,
      isAuthResolved: false,
      isLoading: true,
      isAuthenticated: false,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Settings page</div>
      </ProtectedRoute>,
    );

    const loader = screen.getByRole("status");
    expect(loader).toHaveClass("min-h-dvh");
    expect(loader.querySelector("header")).toHaveClass("fixed");
    expect(loader.querySelector("main")).toHaveClass(
      "pt-[calc(4.5rem+env(safe-area-inset-top))]",
    );
    expect(screen.queryByText("Settings page")).not.toBeInTheDocument();
  });

  it("redirects a posts-only member away from dashboard", async () => {
    vi.mocked(usePathname).mockReturnValue("/");
    useAuthMock.mockReturnValue({
      token: "content-manager-session",
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: true,
      error: null,
      workspace: { access: { featureIds: ["posts"] } },
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Dashboard content</div>
      </ProtectedRoute>,
    );

    expect(screen.queryByText("Dashboard content")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
    await waitFor(() => {
      expect(navigationMocks.replace).toHaveBeenCalledWith("/telegram-posts");
    });
  });

  it("allows a posts-only member to open publications", () => {
    vi.mocked(usePathname).mockReturnValue("/telegram-posts");
    useAuthMock.mockReturnValue({
      token: "content-manager-session",
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: true,
      error: null,
      workspace: { access: { featureIds: ["posts"] } },
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Publications</div>
      </ProtectedRoute>,
    );

    expect(screen.getByText("Publications")).toBeInTheDocument();
    expect(navigationMocks.replace).not.toHaveBeenCalled();
  });

  it("returns to the same page of the new design, or to an allowed one", async () => {
    vi.mocked(usePathname).mockReturnValue("/new/login");
    const session = { isTokenReady: true, isAuthResolved: true, isLoading: false, isAuthenticated: true, error: null };
    for (const [featureIds, target] of [[["finance"], "/new/finance"], [["posts"], "/new/telegram-posts"]] as const) {
      window.history.replaceState({}, "", "/new/login?redirect=%2Fnew%2Ffinance");
      useAuthMock.mockReturnValue({ ...session, workspace: { access: { featureIds } } });
      renderWithProviders(<ProtectedRoute><div>Login page</div></ProtectedRoute>);
      await waitFor(() => expect(navigationMocks.replace).toHaveBeenLastCalledWith(target));
    }
  });

  it("redirects a resolved authenticated login visit to its safe return path", async () => {
    vi.mocked(usePathname).mockReturnValue("/login");
    window.history.replaceState({}, "", "/login?redirect=%2Fsettings");
    useAuthMock.mockReturnValue({
      token: "active-session",
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: true,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Login page</div>
      </ProtectedRoute>,
    );

    expect(screen.getByText("Login page")).toBeInTheDocument();
    await waitFor(() => {
      expect(navigationMocks.replace).toHaveBeenCalledWith("/settings");
    });
  });

  it("renders the registration page without redirecting guests to login", async () => {
    vi.mocked(usePathname).mockReturnValue("/register");
    window.history.replaceState({}, "", "/register");
    useAuthMock.mockReturnValue({
      token: null,
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: false,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Register page</div>
      </ProtectedRoute>,
    );

    expect(await screen.findByText("Register page")).toBeInTheDocument();
    await waitFor(() => {
      expect(navigationMocks.replace).not.toHaveBeenCalled();
    });
  });

  it("keeps password reset pages public for signed-out users", async () => {
    vi.mocked(usePathname).mockReturnValue("/reset-password");
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    useAuthMock.mockReturnValue({
      token: null,
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: false,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Reset password page</div>
      </ProtectedRoute>,
    );

    expect(await screen.findByText("Reset password page")).toBeInTheDocument();
    expect(navigationMocks.replace).not.toHaveBeenCalled();
  });

  it("allows an authenticated user to open an emailed password reset link", async () => {
    vi.mocked(usePathname).mockReturnValue("/reset-password");
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    useAuthMock.mockReturnValue({
      token: "active-session",
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: true,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Authenticated reset page</div>
      </ProtectedRoute>,
    );

    expect(
      await screen.findByText("Authenticated reset page"),
    ).toBeInTheDocument();
    expect(navigationMocks.replace).not.toHaveBeenCalled();
  });

  it("redirects guests from protected pages to login", async () => {
    vi.mocked(usePathname).mockReturnValue("/settings");
    window.history.replaceState({}, "", "/settings");
    useAuthMock.mockReturnValue({
      token: null,
      isTokenReady: true,
      isAuthResolved: true,
      isLoading: false,
      isAuthenticated: false,
      error: null,
    });

    renderWithProviders(
      <ProtectedRoute>
        <div>Settings page</div>
      </ProtectedRoute>,
    );

    await waitFor(() => {
      expect(navigationMocks.replace).toHaveBeenCalledWith(
        "/login?redirect=%2Fsettings",
      );
    });
  });
  it("preserves an expired notification destination through login even when the old workspace has no CRM", async () => {
    const destination = "/ad-sales/inbox?conversationId=target-conversation&workspaceId=target-workspace";
    vi.mocked(usePathname).mockReturnValue("/ad-sales/inbox");
    window.history.replaceState({}, "", destination);
    useAuthMock.mockReturnValue({ token: null, isTokenReady: true, isAuthResolved: true, isLoading: false, isAuthenticated: false, error: null });
    const first = renderWithProviders(<ProtectedRoute><div>Private conversation</div></ProtectedRoute>);
    await waitFor(() => expect(navigationMocks.replace).toHaveBeenCalledWith(`/login?redirect=${encodeURIComponent(destination)}`));
    expect(screen.queryByText("Private conversation")).not.toBeInTheDocument();
    first.unmount(); navigationMocks.replace.mockClear();
    vi.mocked(usePathname).mockReturnValue("/login");
    window.history.replaceState({}, "", `/login?redirect=${encodeURIComponent(destination)}`);
    useAuthMock.mockReturnValue({ token: "restored-session", isTokenReady: true, isAuthResolved: true, isLoading: false, isAuthenticated: true, error: null,
      workspace: { id: "old-workspace", access: { featureIds: ["posts"] } } });
    renderWithProviders(<ProtectedRoute><div>Login page</div></ProtectedRoute>);
    await waitFor(() => expect(navigationMocks.replace).toHaveBeenCalledWith(destination));
  });


  it("waits for the full load of the login page and opens it itself when that load is cancelled", () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    vi.mocked(usePathname).mockReturnValue("/settings");
    window.history.replaceState({}, "", "/settings");
    useAuthMock.mockReturnValue({ isTokenReady: true, isAuthResolved: true, isLoading: false, isAuthenticated: false, error: null });
    leaveForLogin("/settings#login");

    renderWithProviders(<ProtectedRoute><div>Settings page</div></ProtectedRoute>);

    expect(screen.getByRole("status")).toBeInTheDocument();
    vi.advanceTimersByTime(LOGIN_LOAD_TIMEOUT_MS - 1);
    expect(navigationMocks.replace).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(navigationMocks.replace).toHaveBeenCalledExactlyOnceWith("/login?redirect=%2Fsettings%23login");
    expect(isLeavingForLogin()).toBe(false);
  });
});
