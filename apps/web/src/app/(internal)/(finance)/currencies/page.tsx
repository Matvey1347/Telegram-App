import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

export default async function CurrenciesRedirect() {
  await redirectKeepingDesign("/finance");
}
