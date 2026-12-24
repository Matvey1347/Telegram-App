import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_MUTATION_EVENT, api, withQuietApiFeedback } from "./api-client";

vi.mock("./production-confirmation", () => ({
  productionActionHeaders: async () => undefined,
}));

function collect() {
  const phases: string[] = [];
  const listener = (event: Event) =>
    phases.push((event as CustomEvent<{ phase: string }>).detail.phase);
  window.addEventListener(API_MUTATION_EVENT, listener);
  return { phases, stop: () => window.removeEventListener(API_MUTATION_EVENT, listener) };
}

describe("withQuietApiFeedback", () => {
  const original = api.defaults.adapter;
  afterEach(() => {
    api.defaults.adapter = original;
  });

  it("suppresses the automatic success alert inside the scope but not outside it", async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => ({
      data: {}, status: 200, statusText: "OK", headers: {}, config,
    });
    const events = collect();
    await withQuietApiFeedback(() => api.post("/quiet"));
    expect(events.phases).not.toContain("success");
    await api.post("/loud");
    expect(events.phases).toContain("success");
    events.stop();
  });

  it("still announces a failure inside the scope, so an unrelated request cannot fail silently", async () => {
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      Promise.reject(Object.assign(new Error("fail"), { config, isAxiosError: true, response: { status: 500, data: { message: "Nope" }, config } }));
    const events = collect();
    await withQuietApiFeedback(() => api.post("/quiet")).catch(() => undefined);
    expect(events.phases).toContain("error");
    events.stop();
  });
});
