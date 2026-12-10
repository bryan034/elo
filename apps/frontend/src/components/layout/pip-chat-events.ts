import type { PipChatSummary } from '@/lib/api/career';

const openEvent = 'elo:pip-open';
const changedEvent = 'elo:pip-chats-changed';

export function openPipChat(chat: PipChatSummary) {
 window.dispatchEvent(new CustomEvent(openEvent, { detail: chat }));
}

export function onPipChatOpen(listener: (chat: PipChatSummary) => void) {
 const handle = (event: Event) => listener((event as CustomEvent<PipChatSummary>).detail);
 window.addEventListener(openEvent, handle);
 return () => window.removeEventListener(openEvent, handle);
}

export function notifyPipChatsChanged() {
 window.dispatchEvent(new Event(changedEvent));
}

export function onPipChatsChanged(listener: () => void) {
 window.addEventListener(changedEvent, listener);
 return () => window.removeEventListener(changedEvent, listener);
}
