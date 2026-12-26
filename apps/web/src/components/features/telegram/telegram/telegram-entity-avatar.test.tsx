import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramEntityAvatar } from "./telegram-entity-avatar";

const deferredEffects = vi.hoisted(() => [] as Array<() => void>);
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useEffect: (effect: () => void) => deferredEffects.push(effect),
  };
});

describe("TelegramEntityAvatar", () => {
  it("keeps fallback visible when a cached one-pixel image loads before effects", () => {
    deferredEffects.length = 0;
    const { container } = render(
      <TelegramEntityAvatar imageUrl="https://t.me/i/userpic/missing.jpg" />,
    );
    const image = container.querySelector("img")!;
    Object.defineProperty(image, "naturalWidth", {
      configurable: true,
      value: 1,
    });
    Object.defineProperty(image, "naturalHeight", {
      configurable: true,
      value: 1,
    });

    fireEvent.load(image);
    act(() => deferredEffects.splice(0).forEach((effect) => effect()));

    expect(container.firstElementChild).toHaveAttribute(
      "data-entity-avatar",
      "fallback",
    );
    expect(container.textContent).toContain("USER");
  });

  it("retries a previously failed URL after the image source changes away and back", () => {
    deferredEffects.length = 0;
    const { container, rerender } = render(
      <TelegramEntityAvatar imageUrl="https://t.me/i/userpic/a.jpg" />,
    );
    fireEvent.error(container.querySelector("img")!);
    expect(container.firstElementChild).toHaveAttribute(
      "data-entity-avatar",
      "fallback",
    );

    rerender(<TelegramEntityAvatar imageUrl="https://t.me/i/userpic/b.jpg" />);
    rerender(<TelegramEntityAvatar imageUrl="https://t.me/i/userpic/a.jpg" />);

    expect(container.firstElementChild).toHaveAttribute(
      "data-entity-avatar",
      "photo",
    );
  });
});
