const copy = {
  ru: {
    noPosts: "Постов нет", missing: "нет у", missingChannels: ["канала","каналов","каналов"] as const,
    title: "Календарь", plan: "План публикаций", all: "Все планы", schedules: "Расписания",
    unassigned: "К этому расписанию пока не привязаны каналы.",
    occupied: "Занято", past: "Время прошло", free: "Свободно", top: "В топе",
    freeCount: "свободно", add: "добавить", adSlot: "Рекламный слот", releases: "Выходы",
  },
  en: {
    noPosts: "No posts", missing: "missing in", missingChannels: ["channel","channels","channels"] as const,
    title: "Calendar", plan: "Publication plan", all: "All plans", schedules: "Schedules",
    unassigned: "No channels use this schedule yet.",
    occupied: "Occupied", past: "Time passed", free: "Available", top: "On top",
    freeCount: "free", add: "add", adSlot: "Ad slot", releases: "Placements",
  },
};
export const calendarCopy = (ru: boolean) => ru ? copy.ru : copy.en;
