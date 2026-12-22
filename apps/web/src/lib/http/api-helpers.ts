import type { PaginatedResponse } from "../api-types";
import { api, silentFeedbackConfig } from "./api-client";

export async function getPaginated<T>(
  path: string,
  params?: Record<string, unknown>,
): Promise<PaginatedResponse<T>> {
  return (await api.get<PaginatedResponse<T>>(path, { params })).data;
}

export function hasExplicitPagination(params?: Record<string, unknown>) {
  return params?.page != null || params?.pageSize != null;
}

export async function getAllPaginatedItems<T>(
  path: string,
  params?: Record<string, unknown>,
): Promise<T[]> {
  const firstPage = await getPaginated<T>(path, params);
  if (!firstPage.pagination.hasNextPage) {
    return firstPage.items;
  }

  const items = [...firstPage.items];
  for (
    let page = firstPage.pagination.page + 1;
    page <= firstPage.pagination.totalPages;
    page += 1
  ) {
    const nextPage = await getPaginated<T>(path, {
      ...params,
      page,
      pageSize: firstPage.pagination.pageSize,
    });
    items.push(...nextPage.items);
  }
  return items;
}

export const crud = <T>(path: string) => ({
  list: async () => (await api.get<T[]>(path)).data,
  get: async (id: string) => (await api.get<T>(`${path}/${id}`)).data,
  create: async (payload: Record<string, unknown>) =>
    (await api.post<T>(path, payload)).data,
  update: async (id: string, payload: Record<string, unknown>) =>
    (await api.patch<T>(`${path}/${id}`, payload)).data,
  remove: async (id: string) => (await api.delete<T>(`${path}/${id}`)).data,
});

export const quietMutationConfig = silentFeedbackConfig;

export const quietCrud = <T>(path: string) => ({
  list: async () => (await api.get<T[]>(path)).data,
  get: async (id: string) => (await api.get<T>(`${path}/${id}`)).data,
  create: async (payload: Record<string, unknown>) =>
    (await api.post<T>(path, payload, quietMutationConfig)).data,
  update: async (id: string, payload: Record<string, unknown>) =>
    (await api.patch<T>(`${path}/${id}`, payload, quietMutationConfig)).data,
  remove: async (id: string) =>
    (await api.delete<T>(`${path}/${id}`, quietMutationConfig)).data,
});
