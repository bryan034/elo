import { createContext, useContext } from 'react';
import type { Expert, SocialsWorkspace } from '@/lib/api/socials';

export type NetworkTab = 'discover' | 'connections' | 'coffee' | 'saved' | 'expert';

export function networkPath(tab: NetworkTab, expertId?: string) {
 const params = new URLSearchParams();
 if (tab !== 'discover') params.set('tab', tab);
 if (expertId) params.set('expert', expertId);
 return '/chats-socials' + (params.size ? `?${params}` : '');
}

type NetworkContextValue = {
 data: SocialsWorkspace; token: string; tab: NetworkTab;
 refresh: () => void; book: (expert: Expert) => void;
};

export const NetworkContext = createContext<NetworkContextValue | null>(null);

export function useNetwork() {
 const value = useContext(NetworkContext);
 if (!value) throw new Error('Network controls require the expert workspace.');
 return value;
}
