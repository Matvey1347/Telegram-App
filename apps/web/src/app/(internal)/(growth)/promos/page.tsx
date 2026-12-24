import { redirectKeepingDesign } from '@/lib/redirect-keeping-design';

export default async function PromosRedirectPage() {
  await redirectKeepingDesign('/ad-campaigns');
}
