'use client';

import { useSyncExternalStore } from 'react';

const phoneQuery = '(max-width: 600px)';
function subscribe(listener: () => void) {
 const media = window.matchMedia?.(phoneQuery);
 media?.addEventListener('change', listener);
 return () => media?.removeEventListener('change', listener);
}

export const isPhoneLayout = () => window.matchMedia?.(phoneQuery).matches ?? false;

export function usePhoneLayout() {
 return useSyncExternalStore(subscribe, isPhoneLayout, () => false);
}
