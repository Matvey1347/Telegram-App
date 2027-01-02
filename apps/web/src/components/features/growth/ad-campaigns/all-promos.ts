import { promosApi, type Promo } from "@/lib/api";

const PAGE_SIZE = 100;

/** Every page of a promo list, for views that count or group all of it. */
export async function listAllPromos(
  params: Omit<NonNullable<Parameters<typeof promosApi.listPage>[0]>, "page" | "pageSize">,
): Promise<Promo[]> {
  const read = (page: number) => promosApi.listPage({ ...params, page, pageSize: PAGE_SIZE });
  const first = await read(1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, (first.pagination?.totalPages ?? 1) - 1) }, (_, index) => read(index + 2)),
  );
  // A promo saved between two reads can move to the next page and come twice.
  return [...new Map([first, ...rest].flatMap((page) => page.items).map((promo) => [promo.id, promo])).values()];
}
