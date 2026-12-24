import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

export default async function AiPostingRoute() {
  await redirectKeepingDesign("/telegram-posts?postView=ai-posting");
}
