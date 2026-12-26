const copy = {
  ru: {
    noPosts: "Постов нет", untitled: "Без названия", vp: "ВП", part: "(часть)", gift: "бесплатно", due: "не оплачено",
    overlap: "Топ пересекается", broken: "Формат нарушен", views: "Просмотры всего ВП", subscribers: "Подписчики всего ВП",
    requests: ["заявка","заявки","заявок"] as const, joined: "подп.",
    title: "Календарь", plan: "План публикаций", all: "Все планы", schedules: "Расписания",
    unassigned: "К этому расписанию пока не привязаны каналы.",
    occupied: "Занято", past: "Время прошло", unsold: "Не занято", free: "Свободно", top: "В топе",
    freeCount: "свободно", add: "добавить", adSlot: "Рекламный слот", releases: "Выходы",
  },
  en: {
    noPosts: "No posts", untitled: "Untitled", vp: "VP", part: "(part)", gift: "free", due: "unpaid",
    overlap: "Overlap", broken: "Format broken", views: "Views of the whole VP", subscribers: "Subscribers of the whole VP",
    requests: ["request","requests","requests"] as const, joined: "subs",
    title: "Calendar", plan: "Publication plan", all: "All plans", schedules: "Schedules",
    unassigned: "No channels use this schedule yet.",
    occupied: "Occupied", past: "Time passed", unsold: "Not taken", free: "Available", top: "On top",
    freeCount: "free", add: "add", adSlot: "Ad slot", releases: "Placements",
  },
};
export const calendarCopy = (ru: boolean) => ru ? copy.ru : copy.en;

const plural = new Intl.PluralRules("ru");
export function counted(n: number, forms: readonly [string,string,string], ru = true) {
  const form = ru ? plural.select(n) : n===1 ? "one" : "other";
  return n.toLocaleString(ru ? "ru" : "en-GB")+" "+forms[form==="one"?0:form==="few"?1:2];
}
