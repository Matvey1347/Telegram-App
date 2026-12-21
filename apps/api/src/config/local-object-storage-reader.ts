import { readLocalObject } from '../common/object-storage/local-object-storage';

/** Media of the local AI-posting stack by its URL; null outside that stack (never production). */
export const readLocalStackMedia = (url: string) =>
  readLocalObject({ get: (name) => process.env[name] }, url);
