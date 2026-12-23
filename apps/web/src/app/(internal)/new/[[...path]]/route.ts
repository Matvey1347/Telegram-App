import { openDesign } from "@/lib/appearance-override";

/** `/new/<page>` opens the page in the new design whatever the profile says. */
export const GET = (request: Request) => openDesign(request, "/new", "v2");
