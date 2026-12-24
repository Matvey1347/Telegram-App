import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NEW_DESIGN_HEADER, withNewDesign } from "./new-design-url";

/** `redirect` for pages of the internal app: `/new/ai` goes to `/new/ai/usage`, `/ai` to `/ai/usage`. */
export async function redirectKeepingDesign(path: string): Promise<never> {
  redirect((await headers()).has(NEW_DESIGN_HEADER) ? withNewDesign(path) : path);
}
