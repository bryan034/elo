import { LegalPage } from '@/features/legal/legal-page';
import { publicMetadata } from '@/lib/site';

export const metadata = publicMetadata('/privacy', 'Privacy Policy',
 'Read about the personal data elo collects, how it is used and your privacy choices.');

export default function Page() { return <LegalPage doc="privacy"/>; }
