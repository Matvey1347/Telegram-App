import { redirectKeepingDesign } from '@/lib/redirect-keeping-design';

export default async function TelegramUserAccountsRedirectPage() {
  await redirectKeepingDesign('/telegram-channels');
}
