/** Toasts, bot post import and file import: texts of shared hooks used across sections. */
const ruShared: Record<string, string> = {
  "Finish or cancel the current bot post import first.": "Сначала завершите или отмените текущий импорт поста из бота.",
  "The bot post import did not complete.": "Импорт поста из бота не завершён.",
  "Could not load the post from the system bot.": "Не удалось загрузить пост из системного бота.",
  "Could not start the bot post import.": "Не удалось начать импорт поста из бота.",
  "Could not cancel the bot post import.": "Не удалось отменить импорт поста из бота.",
  "Could not send the post to the bot.": "Не удалось отправить пост в бот.",
  "Invite link added successfully.": "Пригласительная ссылка добавлена.",
  "Importing Telegram channels": "Импортируем Telegram-каналы",
  "Checking channels: 0 of {total}": "Проверяем каналы: 0 из {total}",
  "Imported {channel}": "Импортирован {channel}",
  "Could not import {channel}": "Не удалось импортировать {channel}",
  "Imported: {imported}, failed: {failed}": "Импортировано: {imported}, с ошибкой: {failed}",
  "Channels not imported: {count}": "Не импортировано каналов: {count}",
  "Channels imported: {count}": "Импортировано каналов: {count}",
  "Could not import the Telegram channels": "Не удалось импортировать Telegram-каналы",
  "Post {number}: set the sphere and rubric in editorial.": "У публикации {number} укажите сферу и рубрику в editorial.",
  "Post {number} must be a JSON object.": "Публикация {number} должна быть JSON-объектом.",
  "Post {number} has no title.": "У публикации {number} отсутствует title.",
  "Duplicate post ref: {ref}.": "Повторяющийся ref публикации: {ref}.",
  "The file must contain valid JSON.": "Файл должен содержать корректный JSON.",
  "The root of the file must be a JSON object.": "Корнем файла должен быть JSON-объект.",
  "Only version {version} is supported.": "Поддерживается только версия {version}.",
  "Section {section} must be an array.": "Раздел {section} должен быть массивом.",
  "Section delete must be an object.": "Раздел delete должен быть объектом.",
};

export default ruShared;
