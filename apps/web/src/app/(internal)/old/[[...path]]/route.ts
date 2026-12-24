import { openDesign } from "@/lib/appearance-override";

/** `/old/<page>` opens the page in the old design whatever the profile says. */
export const GET = (request: Request) => openDesign(request, "/old", "classic");
