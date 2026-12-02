import type { ReactNode, Ref } from 'react';
import { PipAvatar } from './pip-chat';

export function HelperHeader({ title, onClose, closeRef }: { title: string; onClose: () => void; closeRef?: Ref<HTMLButtonElement> }) {
 return <div className="helper-head">
  <PipAvatar />
  <h2>{title}</h2>
  <button ref={closeRef} type="button" className="helper-close" aria-label="Close chat" onClick={onClose}>Close</button>
 </div>;
}

export function HelperStatus({ children }: { children: ReactNode }) {
 return <p className="helper-status" role="status">{children}</p>;
}

export function HelperOpening({ title, children }: { title: string; children: ReactNode }) {
 return <div className="helper-opening"><h3>{title}</h3>{children}</div>;
}

export function HelperComposer({ children, hint, canSend }: { children: ReactNode; hint: string; canSend: boolean }) {
 return <>
  <div className="helper-compose-box">{children}
   <div className="helper-compose-foot"><button type="submit" disabled={!canSend} aria-label="Send message">↑</button></div>
  </div>
  <p className="helper-compose-hint">{hint}</p>
 </>;
}
