import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NEW_DESIGN_HEADER, NEW_DESIGN_SEARCH_HEADER, withNewDesign } from "./new-design-url";

/**
 * `redirect` for pages of the internal app: `/new/settings/ai-usage?workspaceId=1` goes to `/new/ai/usage?workspaceId=1`.
 * Plain addresses redirect as they always did.
 */
export async function redirectKeepingDesign(path: string): Promise<never> {
  const request = await headers();
  redirect(request.has(NEW_DESIGN_HEADER) ? withNewDesign(withQuery(path, request.get(NEW_DESIGN_SEARCH_HEADER) ?? "")) : path);
}

/** Adds the incoming query; what the target sets itself wins, and `#section` stays last. */
function withQuery(path: string, search: string) {
  const [address, hash] = path.split("#");
  const [pathname, own] = address.split("?");
  const query = new URLSearchParams(own);
  const fixed = new Set(query.keys());
  for (const [key, value] of new URLSearchParams(search)) {
    // `_rsc` belongs to the Next.js router, not to the page.
    if (key !== "_rsc" && !fixed.has(key)) query.append(key, value);
  }
  return pathname + (query.size ? `?${query}` : "") + (hash ? `#${hash}` : "");
}
