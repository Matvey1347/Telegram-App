/** The seeded format is stored under its English name; people see it in their language. */
export function adProductLabel(name: string, ru: boolean) {
  return ru && name === "No auto-delete" ? "Без удаления" : name;
}
