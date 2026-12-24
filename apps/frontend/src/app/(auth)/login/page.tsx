import { AccessScreen } from '@/features/auth/access-screen';
import { publicMetadata } from '@/lib/site';

export const metadata = publicMetadata('/login', 'Sign in',
 'Sign in to your elo account to manage your career goal, CV skills profile, and learning roadmap.');

export default function Page() { return <AccessScreen intent="login"/>; }
