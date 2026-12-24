import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { ChatMarkdown } from './chat-markdown';
import { PipAvatar, PipThinkingLabel } from './pip-chat';
import { ChatInput } from './chat-input';
import { useSwipeClose } from './use-swipe-close';
import '@/styles/side-chat.css';

const panelChange = 'elo:side-chat-panel-change';

export function onSideChatChange(listener: () => void) {
 window.addEventListener(panelChange, listener);
 return () => window.removeEventListener(panelChange, listener);
}

export function SideChatPanel({ id, label, panelRef, overlay, modal, className, onKeyDown, onSwipeClose, children }: {
 id?: string; label: string; panelRef?: Ref<HTMLElement>; overlay?: boolean; modal?: boolean; className?: string; onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void; onSwipeClose?: () => void; children: ReactNode;
}) {
 const panel = useRef<HTMLElement>(null);
 useSwipeClose(panel, onSwipeClose);
 useEffect(() => {
  const viewport = window.visualViewport;
  const node = panel.current;
  if (!viewport || !node) return;
  const fit = () => {
   const inset = Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height);
   const keyboard = inset > 80;
   node.style.setProperty('--side-chat-keyboard', keyboard ? `${inset}px` : '0px');
   node.style.setProperty('--side-chat-visible', keyboard ? `${viewport.height}px` : '100dvh');
   if (keyboard) node.querySelector<HTMLElement>('.adviser-messages')?.scrollTo({ top: Number.MAX_SAFE_INTEGER });
  };
  fit();
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  return () => { viewport.removeEventListener('resize', fit); viewport.removeEventListener('scroll', fit); };
 }, []);
 useEffect(() => {
  const notify = () => { window.dispatchEvent(new Event(panelChange)); };
  notify();
  return notify;
 }, []);
 const classes = ['side-chat side-chat-dock helper-open', overlay && 'side-chat-overlay', className].filter(Boolean).join(' ');
 return <div className={classes}>
  <section id={id} role={modal ? 'dialog' : undefined} aria-modal={modal || undefined} ref={node => {
   panel.current = node;
   if (typeof panelRef === 'function') panelRef(node);
   else if (panelRef) panelRef.current = node;
  }} className="adviser-conversation" aria-label={label} onKeyDown={onKeyDown}>{children}</section>
 </div>;
}

export function SideChatHeader({ context, contextIsTitle, note, onClose, closeLabel = 'Close chat with Pip', closeRef, menu, menuLabel = 'Chat settings' }: {
 context: string; contextIsTitle?: boolean; note?: string; onClose: () => void; closeLabel?: string; closeRef?: Ref<HTMLButtonElement>; menu?: ReactNode; menuLabel?: string;
}) {
 return <div className="adviser-intro">
  <PipAvatar />
  <div className="adviser-intro-text"><h2>Pip</h2><p><span className={contextIsTitle ? 'adviser-context adviser-context-title' : 'adviser-context'}>{context}</span>{note && <span className="adviser-intro-note">{note}</span>}</p></div>
  <div className="adviser-intro-actions">
   {menu && <SideChatMenu label={menuLabel}>{menu}</SideChatMenu>}
   <button ref={closeRef} type="button" className="adviser-icon-button adviser-close" aria-label={closeLabel} onClick={onClose}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
   </button>
  </div>
 </div>;
}

function SideChatMenu({ label, children }: { label: string; children: ReactNode }) {
 const [open, setOpen] = useState(false);
 const menuId = useId();
 const root = useRef<HTMLDivElement>(null);
 const toggle = useRef<HTMLButtonElement>(null);
 useEffect(() => {
  if (!open) return;
  const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
  document.addEventListener('pointerdown', outside);
  return () => document.removeEventListener('pointerdown', outside);
 }, [open]);
 return <div className="side-chat-menu" ref={root} onKeyDown={event => {
  if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); toggle.current?.focus(); }
 }}>
  <button ref={toggle} type="button" className="adviser-icon-button" aria-label={label} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(value => !value)}>
   <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></svg>
  </button>
  {open && <div id={menuId} className="side-chat-menu-panel" role="group" aria-label={label}>{children}</div>}
 </div>;
}

export function SideChatChoice<T extends string>({ label, value, options, onChange }: {
 label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void;
}) {
 const name = useId();
 return <fieldset className="side-chat-choice">
  <legend>{label}</legend>
  <div className="side-chat-segments">{options.map(option => <label key={option.value}>
   <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onChange(option.value)} />
   <span>{option.label}</span>
  </label>)}</div>
 </fieldset>;
}

export function SideChatStatus({ children }: { children: ReactNode }) {
 return <p className="helper-needed" role="status">{children}</p>;
}

export function SideChatMessage({ from, status, className, children }: { from: 'pip' | 'you'; status?: boolean; className?: string; children: ReactNode }) {
 const pip = from === 'pip';
 return <article className={`adviser-message ${pip ? 'assistant' : 'user'}${className ? ` ${className}` : ''}`} role={status ? 'status' : undefined}>{pip && <PipAvatar />}<div className="adviser-bubble"><span className="cv-visually-hidden">{pip ? 'Pip: ' : 'You: '}</span>{pip && typeof children === 'string' ? <ChatMarkdown>{children}</ChatMarkdown> : children}</div></article>;
}

export function SideChatThinking() {
 return <article className="adviser-message assistant adviser-thinking" role="status" aria-label="Pip is thinking"><PipAvatar /><div className="adviser-bubble"><PipThinkingLabel /></div></article>;
}

export function SideChatReplies({ children }: { children: ReactNode }) {
 return <div className="adviser-starters side-chat-replies">{children}</div>;
}

export function SideChatComposer({ id, label, value, onChange, onSend, canSend, disabled, maxLength = 4000, inputRef }: {
 id: string; label: string; value: string; onChange: (value: string) => void; onSend: () => void; canSend: boolean;
 disabled?: boolean; maxLength?: number; inputRef?: Ref<HTMLTextAreaElement>;
}) {
 return <form className="adviser-composer" onSubmit={(event: FormEvent) => { event.preventDefault(); if (canSend) onSend(); }}>
  <label htmlFor={id} className="cv-visually-hidden">{label}</label>
  <div className="adviser-compose-box">
   <div className="adviser-compose-row">
    <ChatInput ref={inputRef} id={id} maxLength={maxLength} value={value} disabled={disabled}
     onChange={event => onChange(event.target.value)} placeholder="Ask Pip anything"/>
    <button type="submit" className="adviser-send" aria-label="Send message" disabled={!canSend}>
     <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
    </button>
   </div>
   <span className="cv-visually-hidden">Enter to send · Shift+Enter for a new line</span>
  </div>
 </form>;
}
