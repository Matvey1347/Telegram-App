import { redirect } from "next/navigation";

export default function Page() {
  redirect("/ad-sales?view=leads");
}
