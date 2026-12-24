'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AccessStatus } from '@/features/auth/access-status';
import { useProfile } from '@/features/profile/profile-provider';
import { startPage } from '@/lib/preferences';

export function EntryActions() {
 const { account, profile, loading, loadError, configError, logoutError, reload, signOut } = useProfile();
 const router = useRouter();
 const pathname = usePathname();
 useEffect(() => {
  if (pathname === '/' && account && profile && !loading) {
   router.replace(profile.onboarding_complete ? startPage() : '/onboarding');
  }
 }, [account, profile, loading, pathname, router]);

 if (account && !loadError && !configError && !logoutError) return <p role="status">Opening your workspace…</p>;
 return <>
  <AccessStatus/>
  {account ? <>
   {loadError && <>
    <p role="status">{loadError}</p>
    <button className="btn ghost" onClick={reload}>Retry profile</button>
   </>}
   <button className="btn ghost" onClick={signOut}>Sign out</button>
  </> : <>
   <Link href="/register" className="btn pri">Create account</Link>
   <Link href="/login" className="btn ghost">Sign in</Link>
  </>}
 </>;
}
