"use client";
import { useEffect, useSyncExternalStore } from 'react';
import { Icon } from '@/components/ui/icon';
import { loadMemberProfile } from '@/lib/api/socials';

type Saved = { owner: string; photo: string | null };
let saved: Saved | null = null;
let loading: string | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
 listeners.add(listener);
 return () => { listeners.delete(listener); };
}

export function rememberAccountPhoto(owner: string, photo: string | null) {
 if (loading === owner) loading = null;
 saved = { owner, photo };
 listeners.forEach(listener => listener());
}

/** The signed-in account's Network profile photo, loaded once per session and shared by every avatar. */
export function useAccountPhoto(token: string | null | undefined) {
 const photo = useSyncExternalStore(subscribe, () => (saved && saved.owner === token ? saved.photo : null), () => null);
 useEffect(() => {
  if (!token || saved?.owner === token || loading === token) return;
  loading = token;
  loadMemberProfile(token).then(
   profile => { if (loading === token) rememberAccountPhoto(token, profile.photo); },
   () => {},
  ).finally(() => { if (loading === token) loading = null; });
 }, [token]);
 return photo;
}

export function initialOf(name: string | null | undefined) {
 return Array.from((name ?? '').trim())[0]?.toLocaleUpperCase() ?? '';
}

export function AccountAvatar({ name, photo, className = 'avatar' }: { name: string | null | undefined; photo: string | null; className?: string }) {
 if (photo) return <img className={`${className} avatar-photo`} src={photo} alt="" aria-hidden="true"/>;
 const initial = initialOf(name);
 return <span className={`${className} avatar-initial`} aria-hidden="true">{initial || <Icon name="user"/>}</span>;
}
