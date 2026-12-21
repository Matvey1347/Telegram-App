import { redirect } from "next/navigation";

// Retired route: AI Usage now lives in the AI section (Spending tab).
export default function Page() {
  redirect("/ai/usage");
}
