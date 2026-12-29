import manifest from "@/app/manifest";

/** The same app installed from a `/new` page: it starts there and does not replace the plain one. */
export const GET = () =>
  Response.json(
    { ...manifest(), id: "/new?app=nexeloq", start_url: "/new?source=pwa" },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
