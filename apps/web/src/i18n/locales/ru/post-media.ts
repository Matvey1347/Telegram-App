import type en from "@/i18n/locales/en/post-media";

const postMedia = {
  "postMedia.kind.PHOTO": "ФОТО",
  "postMedia.kind.VIDEO": "ВИДЕО",
  "postMedia.kind.ANIMATION": "GIF",
  "postMedia.error.kind": "В этой публикации можно использовать только поддерживаемые типы медиа.",
  "postMedia.error.animation": "GIF или анимация должны быть единственным медиа в публикации.",
  "postMedia.error.size": "Размер файла не должен превышать {size} МБ.",
  "postMedia.error.onlyPhotos": "Медиа этой публикации можно заменить только на фото.",
  "postMedia.error.unsupported": "Поддерживаются только фото, GIF и видео MP4 или WebM.",
  "postMedia.error.upload": "Не удалось загрузить медиа. Проверьте, что каждый файл не больше {size} МБ.",
  "postMedia.error.unknownUrl": "Не удалось определить тип медиа. Укажите прямую ссылку на файл фото, видео или GIF.",
  "postMedia.error.invalidUrl": "Введите корректную ссылку HTTP или HTTPS.",
} as const satisfies Record<keyof typeof en, string>;

export default postMedia;
