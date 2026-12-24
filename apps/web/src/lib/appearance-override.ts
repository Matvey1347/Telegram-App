import { DESIGN_OVERRIDE_COOKIE, type AppDesign } from "./appearance";

/**
 * Opens a page in one design until the browser (or the installed app) is closed. The choice
 * saved in the profile stays as it is; picking a design in the profile ends the override.
 */
export function openDesign(request: Request, prefix: string, design: AppDesign) {
  const url = new URL(request.url);
  // One leading slash only: `//host` would leave the site.
  const path = `/${url.pathname.slice(prefix.length).replace(/^[/\\]+/, "")}`;
  return new Response(null, {
    status: 307,
    headers: {
      // Relative, so it stays on the public host behind the proxy.
      Location: `${path}${url.search}`,
      "Set-Cookie": `${DESIGN_OVERRIDE_COOKIE}=${design}; Path=/; SameSite=Lax`,
      "Cache-Control": "no-store",
    },
  });
}
