import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ru from "@/i18n/locales/ru/new-sale";
import { WhereStep } from "./where-step";

// Real Russian catalog; the test is about the caption the channel list shows.
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({
    locale: "ru",
    t: (key: string, vars: Record<string, string | number> = {}) =>
      (ru as Record<string, string>)[key]?.replace(/\{(\w+)\}/g, (_, name) => String(vars[name])) ?? key,
  }),
}));
vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: { listProductsByChannels: vi.fn().mockResolvedValue({}) },
}));

const channel = (id: string, title: string, currentSubscribersCount: number) =>
  ({ id, title, photoUrl: null, currentSubscribersCount }) as never;

it("shows the Russian subscriber form that matches each channel's count", () => {
  const sale = {
    effectiveChannelIds: [],
    productsByChannelId: {},
    setSelectedNetworkId: vi.fn(),
    setSelectedChannelIds: vi.fn(),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WhereStep
        sale={sale as never}
        networks={[]}
        channels={[channel("c4", "Четыре", 4), channel("c5", "Пять", 5)]}
      />
    </QueryClientProvider>,
  );

  expect(screen.getByText("4 подписчика")).toBeInTheDocument();
  expect(screen.getByText("5 подписчиков")).toBeInTheDocument();
});
