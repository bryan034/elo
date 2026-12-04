import { useImperativeHandle, useLayoutEffect, useRef, type FormEvent, type ReactNode, type Ref } from 'react';
import { PipAvatar, PipThinkingLabel } from './pip-chat';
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
 return <article className="adviser-message assistant adviser-thinking" role="status" aria-label="Pip is thinking"><PipAvatar /><div className="adviser-bubble"><PipThinkingLabel /></div></article>;
}

export function SideChatComposer({ id, label, value, onChange, onSend, canSend, disabled, maxLength = 4000, inputRef }: {
 id: string; label: string; value: string; onChange: (value: string) => void; onSend: () => void; canSend: boolean;
 disabled?: boolean; maxLength?: number; inputRef?: Ref<HTMLTextAreaElement>;
}) {
 const input = useRef<HTMLTextAreaElement>(null);
 useImperativeHandle(inputRef, () => input.current!, []);
 useLayoutEffect(() => {
  const box = input.current;
  if (!box) return;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
 }, [value]);
 return <form className="adviser-composer" onSubmit={(event: FormEvent) => { event.preventDefault(); if (canSend) onSend(); }}>
  <label htmlFor={id} className="cv-visually-hidden">{label}</label><div className="adviser-compose-box"><div className="adviser-compose-row"><textarea ref={input} id={id} rows={1} maxLength={maxLength} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder="Ask Pip!" /><button type="submit" className="adviser-send" aria-label="Send message" disabled={!canSend}><span aria-hidden="true">↑</span></button></div>
   <span className="cv-visually-hidden">Enter to send · Shift+Enter for a new line</span></div>
 </form>;
}
