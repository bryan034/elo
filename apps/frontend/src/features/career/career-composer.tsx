import type { ReactNode, Ref } from 'react';
import { ChatInput } from '@/components/ui/chat-input';

export const CHAT_LIMIT = 600;

export function CareerComposer({ id, inputRef, message, onChange, onSend, placeholder, disabled, canSend, rows, before, children }: {
 id?: string; inputRef?: Ref<HTMLTextAreaElement>; message: string; onChange: (value: string) => void;
 onSend: () => void; placeholder: string; disabled?: boolean; canSend: boolean; rows?: number; before?: ReactNode; children?: ReactNode;
}) {
 const blocked = disabled || !message.trim() || !canSend;
 return <form className="agent-composer" onSubmit={event => { event.preventDefault(); if (!blocked) onSend(); }}>
  {before}
  <div className="agent-compose-row">
   <ChatInput id={id} ref={inputRef} rows={rows} aria-label="Message Pip" maxLength={CHAT_LIMIT}
    placeholder={placeholder} disabled={disabled} value={message} onChange={event => onChange(event.target.value)}/>
   <button className="btn pri" aria-label="Send message" disabled={blocked}>↑</button>
  </div>
  {children ?? <p className="cv-visually-hidden">Enter to send · Shift+Enter for a new line</p>}
 </form>;
}
