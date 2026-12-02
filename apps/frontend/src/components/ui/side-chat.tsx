import type { FormEvent, ReactNode, Ref } from 'react';
import { PipAvatar } from './pip-chat';
import '@/styles/side-chat.css';

export function SideChatHeader({ context, note, onClose, closeLabel = 'Close chat with Pip', closeRef }: { context: string; note?: string; onClose: () => void; closeLabel?: string; closeRef?: Ref<HTMLButtonElement> }) {
 return <div className="adviser-intro"><PipAvatar /><div><h2>Pip</h2><p><span className="adviser-context">{context}</span>{note && <span className="adviser-intro-note">{note}</span>}</p></div><button ref={closeRef} type="button" className="btn ghost adviser-close" aria-label={closeLabel} onClick={onClose}>Close</button></div>;
}

export function SideChatStatus({ children }: { children: ReactNode }) {
 return <p className="helper-needed" role="status">{children}</p>;
}

export function SideChatMessage({ from, status, className, children }: { from: 'pip' | 'you'; status?: boolean; className?: string; children: ReactNode }) {
 const pip = from === 'pip';
 return <article className={`adviser-message ${pip ? 'assistant' : 'user'}${className ? ` ${className}` : ''}`} role={status ? 'status' : undefined}>{pip && <PipAvatar />}<div className="adviser-bubble"><span className="cv-visually-hidden">{pip ? 'Pip: ' : 'You: '}</span>{children}</div></article>;
}

export function SideChatThinking() {
 return <article className="adviser-message assistant adviser-thinking" role="status" aria-label="Pip is thinking"><PipAvatar /><div className="adviser-bubble"><p aria-hidden="true"><i /><i /><i /></p></div></article>;
}

export function SideChatComposer({ id, label, value, onChange, onSend, canSend, placeholder, hint, disabled, maxLength = 4000, inputRef, before }: {
 id: string; label: string; value: string; onChange: (value: string) => void; onSend: () => void; canSend: boolean; placeholder: string; hint: string;
 disabled?: boolean; maxLength?: number; inputRef?: Ref<HTMLTextAreaElement>; before?: ReactNode;
}) {
 return <form className="adviser-composer" onSubmit={(event: FormEvent) => { event.preventDefault(); if (canSend) onSend(); }}>
  {before}
  <label htmlFor={id} className="cv-visually-hidden">{label}</label><div className="adviser-compose-box"><div className="adviser-compose-row"><textarea ref={inputRef} id={id} rows={1} maxLength={maxLength} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder={placeholder} /><button type="submit" className="adviser-send" aria-label="Send message" disabled={!canSend}><span aria-hidden="true">↑</span></button></div>
   <div className="adviser-compose-foot"><span className="small">{hint}</span> <span className="cv-visually-hidden">Enter to send · Shift+Enter for a new line</span></div></div>
 </form>;
}
