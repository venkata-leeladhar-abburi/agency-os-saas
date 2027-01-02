import { Legal, legalMetadata } from '@/components/marketing/legal';
import { legalPage } from '@/lib/marketing/legal';

export const metadata = legalMetadata('/terms');

export default function TermsPage() {
  return <Legal page={legalPage('/terms')} />;
}
