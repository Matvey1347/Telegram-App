import type { PublicationSummary } from "@telegram-system/shared";
import { api } from "@/lib/api";

export const readPublicationSummary = async (signal?: AbortSignal) =>
  (await api.get<PublicationSummary>("/publication-summary", { signal })).data;
