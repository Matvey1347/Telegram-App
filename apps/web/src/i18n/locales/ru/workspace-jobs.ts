import type en from "@/i18n/locales/en/workspace-jobs";

/** Titles, stages and outcomes of server jobs. */
const workspaceJobs = {
  "workspaceJobs.title": "Фоновое задание",
  "workspaceJobs.kind.ad_sale.checkout": "Планирование постов сделки",
  "workspaceJobs.kind.ad_sale.edit": "Сохранение сделки",
  "workspaceJobs.kind.ad_sale.cancel_publications": "Отмена публикаций сделки",
  "workspaceJobs.kind.cross_promotion.schedule": "Планирование взаимопиара",
  "workspaceJobs.kind.cross_promotion.remove": "Удаление взаимопиара",
  "workspaceJobs.kind.posts.schedule_batch": "Планирование публикаций",
  "workspaceJobs.kind.posts.reschedule_channel": "Проверка и перепланирование постов",
  "workspaceJobs.kind.posts.unified_import": "Импорт групп и постов",
  "workspaceJobs.kind.posts.import_posts": "Импорт постов",
  "workspaceJobs.kind.posts.import_groups": "Импорт групп постов",
  "workspaceJobs.kind.posts.publish_group": "Публикация группы постов",
  "workspaceJobs.kind.posts.reset_group": "Возврат группы в черновики",
  "workspaceJobs.kind.posts.delete_batch": "Удаление постов",
  "workspaceJobs.kind.channels.sync": "Синхронизация канала",
  "workspaceJobs.kind.channels.sync_all": "Синхронизация каналов",
  "workspaceJobs.kind.channels.import_account": "Добавление каналов аккаунта",
  "workspaceJobs.kind.crm.follow_up_mailing": "Рассылка тем, кто не ответил",
  "workspaceJobs.queued": "Ждёт в очереди…",
  "workspaceJobs.stopping": "Останавливаю…",
  "workspaceJobs.phase.VALIDATING": "Проверяю данные",
  "workspaceJobs.phase.DELETING": "Удаляю посты",
  "workspaceJobs.phase.CREATING_POSTS": "Создаю посты",
  "workspaceJobs.phase.SCHEDULING": "Планирую публикации",
  "workspaceJobs.phase.PUBLISHING": "Публикую посты",
  "workspaceJobs.phase.SYNCING": "Синхронизация",
  "workspaceJobs.phase.SENDING": "Отправляю сообщения",
  "workspaceJobs.phase.SAVING": "Сохраняю",
  "workspaceJobs.result.SUCCEEDED": "Готово: {completed} из {total}",
  "workspaceJobs.result.PARTIAL": "Сделано {completed} из {total}, с ошибкой: {failed}",
  "workspaceJobs.result.FAILED": "Не выполнено: сделано {completed} из {total}",
  "workspaceJobs.result.CANCELLED": "Остановлено: сделано {completed} из {total}",
} as const satisfies Record<keyof typeof en, string>;

export default workspaceJobs;
