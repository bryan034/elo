import { savePipChatRecord, type PipChatRecord, type PipChatSummary } from '@/lib/api/career';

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

// Lists a chat held on another screen under Pip chats; a failure never interrupts that chat.
export async function recordPipChat(token: string, record: PipChatRecord) {
 try {
  await savePipChatRecord({ ...record, title: record.title.slice(0, 120), subject: record.subject?.slice(0, 160),
   messages: record.messages?.slice(-20).map(message => ({ ...message, content: message.content.slice(0, 4000) })) }, token);
  notifyPipChatsChanged();
 } catch {}
}
