// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useJobAdmission } from "./use-job-admission";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track }),
}));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => ({ t: (key: string) => `text of ${key}` }),
}));

const refusal = (code: string) =>
  Object.assign(new Error("Request failed"), {
    isAxiosError: true,
    response: { status: 409, data: { code, message: "Server text" } },
  });

it("explains a refusal with a known code in the language of the page", async () => {
  const { result } = renderHook(() => useJobAdmission());
  const error = refusal("WORKSPACE_JOB_SUBJECT_BUSY");
  await expect(
    result.current("ask", () => Promise.reject(error)),
  ).rejects.toMatchObject({
    message: "text of workspaceJobs.errors.subjectBusy",
    cause: error,
  });
  await expect(
    result.current("ask", () => Promise.reject(refusal("OTHER_REFUSAL"))),
  ).rejects.toThrow("Server text");
  expect(track).not.toHaveBeenCalled();
});
