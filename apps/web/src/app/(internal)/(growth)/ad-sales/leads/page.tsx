import { redirectKeepingDesign } from "@/lib/redirect-keeping-design";

export default async function Page() {
  await redirectKeepingDesign("/ad-sales?view=leads");
}
