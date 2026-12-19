import { useState } from 'react';
import { ApiError, changeDisplayName, profileApi } from '@/lib/api/profile';
import { loadMemberProfile } from '@/lib/api/socials';
import { useProfile } from './profile-provider';

type PendingName = { stage: 'check' | 'refresh'; name: string };

export function useDisplayName() {
 const { account, token, refreshSession } = useProfile();
 const [draft, setDraft] = useState<string | null>(null);
 const [pending, setPending] = useState<PendingName | null>(null);
 const name = pending?.name ?? draft ?? account?.name ?? '';
 const dirty = !!pending || (draft !== null && draft.trim() !== account?.name);

 async function save() {
  if (!token || !account || !dirty) return;
  const next = name.trim();
  if (!next) throw new Error('Enter a display name.');
  let check = pending?.stage === 'check';
  if (!pending) {
   try {
    await changeDisplayName(token, next);
   } catch (cause) {
    if (cause instanceof ApiError && cause.status < 500) throw cause;
    check = true;
   }
  }
  if (check) {
   setPending({ stage: 'check', name: next });
   const current = await profileApi<{ id: string; name: string }>('/auth/session', {}, token).catch(() => null);
   if (!current || current.id !== account.id) throw new Error('We couldn’t confirm your display name. Retry to check it.');
   if (current.name !== next) {
    setPending(null);
    throw new Error('Your display name is still “' + current.name + '”. Review your change and save again.');
   }
  }
  setPending({ stage: 'refresh', name: next });
  try {
   await refreshSession();
   const updated = await loadMemberProfile(token);
   setPending(null);
   setDraft(null);
   return updated;
  } catch {
   throw new Error('Display name saved. Retry to refresh your Network profile.');
  }
 }

 return { name, setName: setDraft, dirty, pending, save };
}
