import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

export default async function TelegramChannelNetworksPage() {
  await redirectKeepingDesign("/telegram-channels?tab=networks");
}
