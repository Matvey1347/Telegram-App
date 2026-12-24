import manifest from "@/app/manifest";

/** The same app installed from a `/new` page: it starts there and does not replace the plain one. */
export const GET = () => {
  const base = manifest();
  const icons = base.icons?.map((icon) => ({ ...icon, src: icon.src.replace("/brand/nexeloq-icon-v2-", "/brand/v2/app-icon-") }));
  return Response.json(
    { ...base, icons, id: "/new?app=nexeloq", start_url: "/new?source=pwa", background_color: "#ffffff", theme_color: "#ffffff" },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
};
