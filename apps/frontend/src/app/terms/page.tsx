import { LegalPage } from '@/features/legal/legal-page';
import { publicMetadata } from '@/lib/site';

export const metadata = publicMetadata('/terms', 'Terms of Service',
 'Read the Terms of Service for using elo.');

export default function Page() { return <LegalPage doc="terms"/>; }
