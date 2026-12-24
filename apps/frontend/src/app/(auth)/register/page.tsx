import { AccessScreen } from '@/features/auth/access-screen';
import { publicMetadata } from '@/lib/site';

export const metadata = publicMetadata('/register', 'Create account',
 'Create an elo account to explore careers, evaluate skill gaps against your CV, and build a study roadmap in Singapore.');

export default function Page() { return <AccessScreen intent="register"/>; }
