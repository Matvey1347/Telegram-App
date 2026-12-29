import type en from "@/i18n/locales/en/telegram/posts/editor";

const messages = {
  "telegram.posts.editor.title": "Внутреннее название",
  "telegram.posts.editor.text": "Текст для Telegram",
  "telegram.posts.editor.write": "Напишите публикацию для Telegram…",
  "telegram.posts.editor.saveDraft": "Сохранить как черновик",
  "telegram.posts.editor.publishNow": "Опубликовать сейчас",
  "telegram.posts.editor.history": "История публикации",
  "telegram.posts.editor.noGroup": "Без группы",
  "telegram.posts.editor.member": "Участник",
  "telegram.posts.editor.publishingMode": "Режим публикации",
  "telegram.posts.editor.publishDate": "Дата публикации",
  "telegram.posts.editor.selectDate": "Выберите дату",
  "telegram.posts.editor.publishTime": "Время публикации",
  "telegram.posts.editor.openHistory": "Открыть историю публикации",
  "telegram.posts.editor.posts": "Публикации",
  "telegram.posts.editor.aiOnly": "Только ИИ",
  "telegram.posts.editor.aiGenerated": "Создано ИИ",
  "telegram.posts.editor.moveToChannel": "Переместить в другой канал",
  "telegram.posts.editor.selectAll": "Выбрать все публикации канала",
  "telegram.posts.editor.selectAllInTab": "Выбрать все публикации во вкладке",
  "telegram.posts.editor.deleteSelected": "Удалить выбранные публикации",
  "telegram.posts.editor.deletePost": "Удалить публикацию",
  "telegram.posts.editor.restoreBackup": "Восстановить резервную копию",
  "telegram.posts.editor.saving": "Сохранение…",
  "telegram.posts.editor.movePost": "Переместить публикацию",
  "telegram.posts.editor.targetChannel": "Целевой канал",
  "telegram.posts.editor.moveDescription":
    "Черновики останутся черновиками. Запланированные публикации будут созданы на то же время. Опубликованные станут черновиками, а старые сообщения Telegram останутся.",
  "telegram.posts.editor.moving": "Перемещаем публикацию…",
  "telegram.posts.editor.publishDependenciesFirst":
    "Сначала опубликуйте связанные публикации и синхронизируйте их с Telegram.",
  "telegram.posts.editor.number": "номер {number}",
  "telegram.posts.editor.restoreWarning":
    "Восстановление сразу заменит текущее содержимое редактора резервной версией и переведёт публикацию в черновик.",
  "telegram.posts.editor.restoreConfirmTitle":
    "Для подтверждения точно введите текущее название публикации:",
  "telegram.posts.editor.sidebarOrderSaved": "Новый порядок в списке сохранён.",
  "telegram.posts.editor.returnedToDraft": "«{title}» возвращена в черновики.",
  "telegram.posts.editor.deletePosts": "Удалить публикации",
  "telegram.posts.editor.deleting": "Удаляем выбранные публикации…",
  "telegram.posts.editor.deleteResult":
    "Удалено: {deleted}, с ошибкой: {failed}, пропущено: {skipped}.",
  "telegram.posts.editor.invalidPublishTime":
    "Время публикации должно быть в формате ЧЧ:ММ.",
  "telegram.posts.editor.postOrderSaved": "Новый порядок публикаций сохранён.",
  "telegram.posts.editor.readOnlyDelete":
    "Синхронизированные публикации Telegram доступны только для чтения, их нельзя удалить.",
  "telegram.posts.editor.showLinks":
    "Показать публикации со ссылкой на эту публикацию",
  "telegram.posts.editor.validation.busy":
    "Сохранение или публикация уже выполняется.",
  "telegram.posts.editor.validation.readOnly":
    "Синхронизированные публикации Telegram доступны только для чтения.",
  "telegram.posts.editor.validation.saving": "Публикация сохраняется.",
  "telegram.posts.editor.validation.icon":
    "Дождитесь загрузки выбранного значка.",
  "telegram.posts.editor.validation.images":
    "Дождитесь завершения загрузки изображений.",
  "telegram.posts.editor.validation.title": "Укажите внутреннее название.",
  "telegram.posts.editor.validation.content":
    "Добавьте текст для Telegram или хотя бы одно изображение.",
  "telegram.posts.editor.validation.schedule":
    "Укажите дату и время публикации.",
  "telegram.posts.editor.validation.time":
    "Укажите время публикации в формате ЧЧ:ММ.",
  "telegram.posts.editor.publishedPost": "Опубликованная публикация",
  "telegram.posts.editor.editPost": "Изменить публикацию",
  "telegram.posts.editor.returning": "Возвращаем…",
  "telegram.posts.editor.returnDraft": "Вернуть в черновики",
  "telegram.posts.editor.recoverMissing": "Проверить и восстановить через бота",
  "telegram.posts.editor.recoverMissingDone": "Бот опубликует пост в назначенное время.",
  "telegram.posts.editor.recoverMissingError": "Не удалось подтвердить отсутствие отложенного поста в Telegram. Обновите пост и проверьте Telegram.",
  "telegram.posts.editor.publish": "Опубликовать",
  "telegram.posts.editor.updateText": "Обновить текст в Telegram",
  "telegram.posts.editor.saveDraftAction": "Сохранить черновик",
  "telegram.posts.editor.updateScheduled":
    "Обновить запланированную публикацию",
  "telegram.posts.editor.schedulePost": "Запланировать публикацию",
  "telegram.posts.editor.drafts": "Черновики",
  "telegram.posts.editor.scheduled": "Запланировано",
  "telegram.posts.editor.published": "Опубликовано",
  "telegram.posts.editor.clear": "Очистить",
  "telegram.posts.editor.selectAllAction": "Выбрать все",
  "telegram.posts.editor.clearAll": "Снять выбор",
  "telegram.posts.editor.clearTab": "Снять выбор во вкладке",
  "telegram.posts.editor.removeAfter": "Удалить после публикации",
  "telegram.posts.editor.removeAfterHint": "Публикация будет удалена из Telegram после выхода.",
  "telegram.posts.editor.noAutoDelete": "Не удалять автоматически",
  "telegram.posts.editor.all": "Все",
  "telegram.posts.editor.allInThisTab": "Все во вкладке",
  "telegram.posts.editor.syncedCannotDelete":
    "Синхронизированные публикации Telegram нельзя удалить",
  "telegram.posts.editor.deleteSelectedAction": "Удалить выбранные",
  "telegram.posts.editor.noSearchResults": "По этому запросу публикаций нет",
  "telegram.posts.editor.deleteScheduledDescription":
    "Запланированное сообщение будет отменено в Telegram и удалено из системы.",
  "telegram.posts.editor.deleteDescription":
    "Запись будет удалена только из системы. Опубликованное сообщение останется в Telegram.",
  "telegram.posts.editor.deleteSelectedScheduledDescription":
    "Выбранные запланированные сообщения будут отменены в Telegram, а записи удалены из системы. Опубликованные сообщения останутся.",
  "telegram.posts.editor.deleteSelectedDescription":
    "Выбранные записи будут удалены только из системы. Опубликованные сообщения останутся в Telegram.",
  "telegram.posts.editor.restoring": "Восстанавливаем…",
  "telegram.posts.editor.restoreVersion": "Восстановить эту версию",
  "telegram.posts.editor.longText.imagesFirst":
    "Сначала опубликовать изображения, затем текст отдельным сообщением",
  "telegram.posts.editor.longText.imagesFirstDescription":
    "Изображения будут без подписи, а полный текст отправится следом.",
  "telegram.posts.editor.longText.captionFirst":
    "Опубликовать изображение с короткой подписью",
  "telegram.posts.editor.longText.captionFirstDescription":
    "Использовать максимальную подпись, затем отправить оставшийся текст.",
  "telegram.posts.editor.longText.readOnly":
    "Выбранный при публикации вариант. Длина текста: {count}.",
  "telegram.posts.editor.longText.choose":
    "Чтобы остаться в одном сообщении Telegram, текст с изображениями должен быть не длиннее 1024 символов. Текущая длина: {count}. Выберите способ публикации оставшегося текста:",
  "telegram.posts.editor.longText.selected": "Выбрано при публикации",
  "telegram.posts.editor.schedule.system": "Запланировать через Nexeloq",
  "telegram.posts.editor.schedule.telegram": "Запланировать в Telegram",
  "telegram.posts.editor.schedule.systemResult":
    "«{title}» запланирована для автоматической публикации системой Telegram. Для встроенных кнопок нужна доставка системой, поэтому публикация появится в Telegram во время отправки, а не в списке запланированных сообщений Telegram.",
  "telegram.posts.editor.schedule.telegramResult":
    "«{title}» запланирована в Telegram.",
  "telegram.posts.editor.publishMode.imagesThenText":
    "Опубликовано как изображения, затем полный текст",
  "telegram.posts.editor.publishMode.captionThenText":
    "Опубликовано с короткой подписью, затем оставшийся текст",
  "telegram.posts.editor.publishMode.imageCaption":
    "Опубликовано как изображение с подписью",
  "telegram.posts.editor.publishMode.textParts":
    "Опубликовано несколькими текстовыми сообщениями",
  "telegram.posts.editor.publishMode.text": "Опубликовано текстовым сообщением",
  "telegram.posts.editor.botAccessConfirmed":
    "Доступ системного бота подтверждён. Теперь можно добавлять встроенные кнопки.",
  "telegram.posts.editor.botAccessError":
    "Не удалось проверить доступ системного бота.",
  "telegram.posts.editor.sendToBot": "Отправить в бота",
  "telegram.posts.editor.sendingToBot": "Отправляем в бота…",
  "telegram.posts.editor.sentToBot": "✓ Отправлено в бота",
  "telegram.posts.editor.sendToBotError":
    "Не удалось отправить текущую публикацию системному боту.",
  "telegram.posts.editor.restored":
    "«{title}» восстановлена из резервной копии и перенесена в черновики.",
  "telegram.posts.editor.restoreError":
    "Не удалось восстановить резервную копию публикации.",
  "telegram.posts.editor.returnDraftError":
    "Не удалось вернуть публикацию в черновики.",
  "telegram.posts.editor.deleted": "«{title}» удалена.",
  "telegram.posts.editor.deletedCount": "Удалено публикаций: {count}.",
  "telegram.posts.editor.deleteResultShort":
    "Удалено: {successful}; с ошибкой: {failed}.",
  "telegram.posts.editor.deleteError": "Не удалось удалить публикации.",
  "telegram.posts.editor.publishedAgain":
    "«{title}» опубликована повторно с новой ссылкой Telegram.",
  "telegram.posts.editor.updatedTelegram": "«{title}» обновлена в Telegram.",
  "telegram.posts.editor.publishedNamed": "«{title}» опубликована.",
  "telegram.posts.editor.savedNamed": "«{title}» сохранена.",
  "telegram.posts.editor.saveError": "Не удалось сохранить «{title}».",
  "telegram.posts.editor.savingNamed": "Сохраняем «{title}»…",
  "telegram.posts.editor.loadingPost": "Загружаем публикацию…",
  "telegram.posts.editor.publishedEditable":
    "После публикации текст в Telegram всё ещё можно обновить",
  "telegram.posts.editor.photosReplaceable":
    "Можно заменить только существующие фото, сохранив их количество. Видео и GIF нельзя изменить после отправки или планирования.",
  "telegram.posts.editor.mediaNotReplaceable":
    "После отправки или планирования медиа можно заменить только в публикации, состоящей исключительно из фото.",
  "telegram.posts.editor.longTextOnly":
    "После форматирования текстовые сообщения Telegram ограничены 4096 символами. Текущая длина: {length}. Публикация будет отправлена отдельными сообщениями: {count}.",
  "telegram.posts.editor.selectNamed": "Выбрать «{title}»",
  "telegram.posts.editor.unselectNamed": "Снять выбор с «{title}»",
  "telegram.posts.editor.moveNamed": "Переместить «{title}»",
  "telegram.posts.editor.deleteNamed": "Удалить «{title}»",
  "telegram.posts.editor.noStatusPosts":
    "Нет публикаций со статусом «{status}»",
  "telegram.posts.editor.selectedPosts": "Выбрано публикаций: {count}",
  "telegram.posts.editor.error.noPost": "Публикация не выбрана.",
  "telegram.posts.editor.error.publishingSource":
    "Перед публикацией подключите активный аккаунт или бота с правом публикации в этом канале.",
  "telegram.posts.editor.error.reorder":
    "Не удалось изменить порядок публикаций.",
  "telegram.posts.editor.error.inlineButtonsPermission":
    "В публикации есть встроенные кнопки. Перед отправкой подключите активного бота рабочего пространства и выдайте ему право публиковать в этом канале.",
  "telegram.posts.editor.error.inlineButtonUrl":
    "У каждой встроенной кнопки должны быть текст и корректная ссылка HTTP(S) или tg://.",
} as const satisfies Record<keyof typeof en, string>;

export default messages;
