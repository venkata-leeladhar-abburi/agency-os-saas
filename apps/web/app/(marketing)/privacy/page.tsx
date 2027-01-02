import { Legal, legalMetadata } from '@/components/marketing/legal';
import { legalPage } from '@/lib/marketing/legal';

export const metadata = legalMetadata('/privacy');

export default function PrivacyPage() {
  return <Legal page={legalPage('/privacy')} />;
}
