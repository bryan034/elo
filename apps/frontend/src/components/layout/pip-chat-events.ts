import { savePipChatRecord, type PipChatRecord, type PipChatSummary } from '@/lib/api/career';

const openEvent = 'elo:pip-open';
const changedEvent = 'elo:pip-chats-changed';
const saveFailedEvent = 'elo:pip-chat-save-failed';
const shownEvent = 'elo:pip-shown';
const pageChatEvent = 'elo:page-side-chat-opened';

let pipOpen = false;
export const isPipChatOpen = () => pipOpen;

export function setPipChatOpen(open: boolean) {
 pipOpen = open;
 if (open) window.dispatchEvent(new Event(shownEvent));
}

export function onPipChatShown(listener: () => void) {
 window.addEventListener(shownEvent, listener);
 return () => window.removeEventListener(shownEvent, listener);
}

export function notifyPageSideChatOpened() {
 window.dispatchEvent(new Event(pageChatEvent));
}

export function onPageSideChatOpened(listener: () => void) {
 window.addEventListener(pageChatEvent, listener);
 return () => window.removeEventListener(pageChatEvent, listener);
}

export function openPipChat(chat: PipChatSummary | null) {
 window.dispatchEvent(new CustomEvent(openEvent, { detail: chat }));
}

export function onPipChatOpen(listener: (chat: PipChatSummary | null) => void) {
 const handle = (event: Event) => listener((event as CustomEvent<PipChatSummary | null>).detail);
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

export function onPipChatSaveFailed(listener: () => void) {
 window.addEventListener(saveFailedEvent, listener);
 return () => window.removeEventListener(saveFailedEvent, listener);
}

function limitCharacters(value: string, limit: number) {
 return value.length <= limit ? value : Array.from(value).slice(0, limit).join('');
}

export async function recordPipChat(token: string, record: PipChatRecord) {
 try {
  await savePipChatRecord({
   ...record, title: limitCharacters(record.title, 120), subject: record.subject && limitCharacters(record.subject, 160),
   messages: record.messages?.filter(message => message.content.trim()).slice(-20)
    .map(message => ({ ...message, content: limitCharacters(message.content, 4000) })),
  }, token);
  notifyPipChatsChanged();
 } catch {
  window.dispatchEvent(new Event(saveFailedEvent));
 }
}
