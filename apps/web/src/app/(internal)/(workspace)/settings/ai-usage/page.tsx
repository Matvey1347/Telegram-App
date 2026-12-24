import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

// Retired route: AI Usage now lives in the AI section (Spending tab).
export default async function Page() {
  await redirectKeepingDesign("/ai/usage");
}
