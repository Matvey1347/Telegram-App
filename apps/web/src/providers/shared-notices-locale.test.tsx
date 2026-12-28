import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Input } from "@/components/ui/primitives";
import { CardActionsMenu } from "@/components/ui/card-actions-menu";
import { MoneyStack } from "@/components/ui/money-stack";
import { useModalAction } from "@/hooks/use-modal-action";
import { API_MUTATION_EVENT } from "@/lib/http/api-client";
import { RussianI18nProvider } from "@/test/render-with-i18n";
import {
  TelegramSystemBotImportConflictProvider,
  useTelegramSystemBotImportConflict,
} from "./telegram-system-bot-import-conflict-provider";
import { ToastProvider, useAppToast } from "./toast-provider";

vi.mock("next/navigation", () => ({ usePathname: () => "/new/roles" }));

const wrapper = ({ children }: React.PropsWithChildren) => (
  <RussianI18nProvider>
    <ToastProvider>{children}</ToastProvider>
  </RussianI18nProvider>
);

describe("shared notices on the Russian interface", () => {
  it("names a failed request and its codes in Russian", () => {
    render(<div />, { wrapper });
    act(() => {
      window.dispatchEvent(
        new CustomEvent(API_MUTATION_EVENT, {
          detail: { id: "1", phase: "error", correlationId: "corr-1" },
        }),
      );
    });
    expect(screen.getByText("Не удалось выполнить действие.")).toBeInTheDocument();
    expect(screen.getByText(/ID запроса: corr-1/)).toBeInTheDocument();
  });

  it("shows a progress notice without its own text in Russian", () => {
    const { result } = renderHook(() => useAppToast(), { wrapper });
    act(() => result.current.setProgress({ id: "p", title: "Каналы", message: "" }));
    expect(screen.getByText("Выполняем…")).toBeInTheDocument();
  });

  it("names the default actions of a card in Russian", () => {
    render(<CardActionsMenu label="Действия" onEdit={vi.fn()} onDelete={vi.fn()}>{null}</CardActionsMenu>, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Действия" }));
    expect(screen.getByRole("menuitem", { name: "Изменить" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Удалить" })).toBeInTheDocument();
  });

  it("refuses a second action in Russian", async () => {
    const { result } = renderHook(() => useModalAction(), { wrapper });
    await act(async () => {
      void result.current.run(() => new Promise(() => {}));
      await expect(
        result.current.run(async () => 1, { rethrow: true }),
      ).rejects.toThrow("Другое действие ещё выполняется.");
    });
  });

  it("asks about an unfinished bot import in Russian", () => {
    function Start() {
      const confirm = useTelegramSystemBotImportConflict();
      return <button type="button" onClick={() => void confirm()}>start</button>;
    }
    render(
      <TelegramSystemBotImportConflictProvider><Start /></TelegramSystemBotImportConflictProvider>,
      { wrapper },
    );
    fireEvent.click(screen.getByRole("button", { name: "start" }));
    expect(screen.getByRole("heading", { name: "Заменить текущий импорт из бота?" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Заменить импорт" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Отмена" })).toBeVisible();
  });

  it("labels the password button and a missing rate in Russian", () => {
    render(
      <>
        <Input type="password" aria-label="Пароль" />
        <MoneyStack
          amount={10}
          currency="USD"
          settings={{ primaryCurrency: "EUR", secondaryCurrency: "UAH", tertiaryCurrency: "UAH", currencyDisplayMode: "code" } as never}
          rates={[]}
        />
      </>,
      { wrapper },
    );
    expect(screen.getByRole("button", { name: "Показать пароль" })).toBeInTheDocument();
    expect(screen.getAllByText(/Нет курса/).length).toBeGreaterThan(0);
  });
});
