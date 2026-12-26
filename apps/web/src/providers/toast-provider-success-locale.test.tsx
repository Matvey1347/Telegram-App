import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_MUTATION_EVENT } from "@/lib/http/api-client";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";

vi.mock("next/navigation", () => ({ usePathname: () => "/new/roles" }));

function renderToasts(locale: "ru" | "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <ToastProvider>
        <div />
      </ToastProvider>
    </I18nProvider>,
  );
}

function emitSuccess(id: string, method: string) {
  act(() => {
    window.dispatchEvent(
      new CustomEvent(API_MUTATION_EVENT, {
        detail: { id, phase: "success", method },
      }),
    );
  });
}

describe("mutation success notices follow the interface language", () => {
  afterEach(() => {
    document.cookie = "telegram-system-locale=; Path=/; Max-Age=0";
  });

  it("shows Russian notices for create, save and delete", () => {
    renderToasts("ru");
    emitSuccess("ru-create", "post");
    expect(screen.getByText("Успешно создано.")).toBeInTheDocument();
    emitSuccess("ru-save", "put");
    expect(screen.getByText("Успешно сохранено.")).toBeInTheDocument();
    emitSuccess("ru-delete", "delete");
    expect(screen.getByText("Успешно удалено.")).toBeInTheDocument();
    expect(screen.queryByText(/successfully/)).not.toBeInTheDocument();
  });

  it("keeps the English notices on the English interface", () => {
    renderToasts("en");
    emitSuccess("en-create", "post");
    expect(screen.getByText("Created successfully.")).toBeInTheDocument();
  });
});
