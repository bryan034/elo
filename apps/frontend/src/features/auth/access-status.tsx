'use client';
import { useProfile } from '@/features/profile/profile-provider';

export function AccessStatus() {
 const { logoutError, retryLogout, configError, reload } = useProfile();
 return <>
  {configError && <div role="alert"><p className="error">Account access unavailable: {configError}</p><button className="btn ghost" onClick={reload}>Retry connection</button></div>}
  {logoutError && <div role="alert"><p className="error">{logoutError}</p><button className="btn ghost" onClick={retryLogout}>Retry sign-out</button></div>}
 </>;
}
