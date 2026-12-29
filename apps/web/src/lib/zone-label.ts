const RU: Record<string, string> = {
  "Europe/Kyiv": "по Киеву", "Europe/Kiev": "по Киеву", "Europe/Warsaw": "по Варшаве", "Europe/Berlin": "по Берлину",
  "Europe/Prague": "по Праге", "Europe/Vilnius": "по Вильнюсу", "Europe/Riga": "по Риге", "Europe/Chisinau": "по Кишинёву",
  "Europe/London": "по Лондону", "Europe/Paris": "по Парижу", "Europe/Madrid": "по Мадриду", "Europe/Lisbon": "по Лиссабону",
  "Europe/Istanbul": "по Стамбулу", "Asia/Tbilisi": "по Тбилиси", "Asia/Almaty": "по Алматы", "Asia/Dubai": "по Дубаю",
};

/** "по Киеву" instead of the raw `Europe/Kyiv`; a zone without a known Russian form is shown by its city. */
export function zoneLabel(zone: string, ru: boolean) {
  const city = zone.split("/").at(-1)!.replaceAll("_", " ");
  return ru ? RU[zone] ?? city : city;
}
