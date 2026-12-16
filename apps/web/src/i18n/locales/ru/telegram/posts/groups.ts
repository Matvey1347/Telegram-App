import type en from "@/i18n/locales/en/telegram/posts/groups";
const messages = {
  "telegram.posts.groups.title": "Группы публикаций",
  "telegram.posts.groups.create": "Создать группу",
  "telegram.posts.groups.edit": "Изменить группу",
  "telegram.posts.groups.move": "Переместить группу",
  "telegram.posts.groups.publishAll": "Опубликовать все публикации",
  "telegram.posts.groups.schedule": "Запланировать последовательность",
  "telegram.posts.groups.delete": "Удалить группу",
  "telegram.posts.groups.deleteDescription":
    "Удалить группу? Публикации не удалятся, но останутся без группы.",
  "telegram.posts.groups.archive": "Архивировать группу",
  "telegram.posts.groups.restore": "Восстановить группу",
  "telegram.posts.groups.active": "Активные",
  "telegram.posts.groups.archived": "Архивированные",
  "telegram.posts.groups.status": "Статус групп",
  "telegram.posts.groups.loadError":
    "Не удалось загрузить группы. Попробуйте ещё раз.",
  "telegram.posts.groups.postsInGroup": "Публикации в группе",
  "telegram.posts.groups.makeDraftsTitle":
    "Вернуть все публикации в черновики?",
  "telegram.posts.groups.open": "Открыть группу",
  "telegram.posts.groups.titleField": "Название",
  "telegram.posts.groups.icon": "Значок",
  "telegram.posts.groups.description": "Описание",
  "telegram.posts.groups.numberByStatus": "Нумеровать по статусу",
  "telegram.posts.groups.numberByStatusDescription":
    "Если включено, черновики, запланированные и опубликованные публикации используют отдельные счётчики.",
  "telegram.posts.groups.createdBy": "Создано пользователем",
  "telegram.posts.groups.targetChannel": "Целевой канал",
  "telegram.posts.groups.chooseSlot": "Выберите слот или своё время",
  "telegram.posts.groups.publishAllTitle": "Опубликовать все публикации",
  "telegram.posts.groups.startDate": "Начальная дата",
  "telegram.posts.groups.time": "Время",
  "telegram.posts.groups.intervalDays": "Интервал в днях",
  "telegram.posts.groups.timezone": "Часовой пояс",
  "telegram.posts.groups.back": "Назад к группам",
  "telegram.posts.groups.addPosts": "Добавить публикации",
  "telegram.posts.groups.publishAllAction": "Опубликовать все",
  "telegram.posts.groups.makeDrafts": "Вернуть в черновики",
  "telegram.posts.groups.noDescription": "Нет описания",
  "telegram.posts.groups.groupType": "Тип группы",
  "telegram.posts.groups.systemGroup": "Системная группа",
  "telegram.posts.groups.telegramChannel": "Канал Telegram",
  "telegram.posts.groups.dragToReorder":
    "Перетаскивайте карточки, чтобы изменить порядок",
  "telegram.posts.groups.namedSeries":
    "Именованные серии публикаций этого Telegram-канала",
  "telegram.posts.groups.save": "Сохранить группу",
  "telegram.posts.groups.saved": "Группа сохранена",
  "telegram.posts.groups.moveDescription":
    "Черновики останутся черновиками. Запланированные публикации будут созданы на то же время. Опубликованные станут черновиками, а старые сообщения Telegram останутся.",
  "telegram.posts.groups.scheduledDraftDescription":
    "Запланированные публикации Telegram будут отменены. Уже опубликованные сообщения останутся в канале.",
  "telegram.posts.groups.makeAllDrafts": "Вернуть все в черновики",
  "telegram.posts.groups.notLinked":
    "На эту публикацию не ссылаются другие публикации канала.",
  "telegram.posts.groups.publishDescription":
    "Черновики будут опубликованы сейчас. Запланированные публикации можно отменить и опубликовать сейчас. Уже опубликованные будут пропущены, если не включить их явно.",
  "telegram.posts.groups.includeScheduled": "Включить запланированные",
  "telegram.posts.groups.retryFailed": "Повторить публикации с ошибкой",
  "telegram.posts.groups.republishPublished":
    "Опубликовать уже опубликованные повторно",
  "telegram.posts.groups.overwriteScheduled": "Перезаписать запланированные",
  "telegram.posts.groups.draftsOnly": "Только черновики",
  "telegram.posts.groups.includeFailed": "Включить публикации с ошибкой",
  "telegram.posts.groups.empty": "В этой группе пока нет публикаций.",
  "telegram.posts.groups.actionsNamed": "Действия для «{title}»",
  "telegram.posts.groups.moving": "Перемещение группы",
  "telegram.posts.groups.movingNamed": "Переместить «{title}»",
  "telegram.posts.groups.publishProgress": "Публикация записей",
  "telegram.posts.groups.scheduleProgress": "Планирование публикаций",
  "telegram.posts.groups.draftProgress": "Перевод публикаций в черновики",
  "telegram.posts.groups.actionFailed":
    "Не удалось выполнить действие «{action}».",
  "telegram.posts.groups.emptyAll":
    "Групп пока нет. Создайте первую именованную серию публикаций.",
} as const satisfies Record<keyof typeof en, string>;
export default messages;
