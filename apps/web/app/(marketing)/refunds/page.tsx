import { Legal, legalMetadata } from '@/components/marketing/legal';
import { legalPage } from '@/lib/marketing/legal';

export const metadata = legalMetadata('/refunds');

export default function RefundsPage() {
  return <Legal page={legalPage('/refunds')} />;
}
