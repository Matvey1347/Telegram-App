export function legacyPromoTarget(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get("section") !== "promo" && !(params.get("view") === "promos" && !params.has("section"))) return null;
  params.delete("section");
  params.delete("view");
  return `/promos${params.size ? `?${params}` : ""}`;
}
