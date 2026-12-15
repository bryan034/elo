'use client';

import { useEffect, useRef } from 'react';
import '@/styles/premium-welcome.css';

export function PremiumWelcome({ name, touring, onContinue }: { name: string; touring: boolean; onContinue: () => void }) {
 const button = useRef<HTMLButtonElement>(null);
 useEffect(() => { button.current?.focus(); }, []);
 return <div className="premium-dialog-veil">
  <div className="premium-welcome" role="dialog" aria-modal="true" aria-labelledby="premium-welcome-title" aria-describedby="premium-welcome-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onContinue(); }
    if (event.key === 'Tab') { event.preventDefault(); button.current?.focus(); }
   }}>
   <div className="premium-welcome-hero">
    <img src="/brand/pip-the-sprout.svg#blow-kiss" alt="Pip blowing a kiss" width={168} height={168} />
    <p>Thank you! <span aria-hidden="true">💚</span></p>
   </div>
   <div className="premium-welcome-body">
    <h2 id="premium-welcome-title">Thank you, <em>{name}.</em></h2>
    <p id="premium-welcome-description">Thanks for doing our UAT. Your feedback helps us build elo. You now have <strong>Premium</strong> until payment is required.</p>
    <div className="premium-welcome-note"><strong>You won’t be charged automatically.</strong>We’ll notify you first, before any payment is required.</div>
    <button ref={button} type="button" onClick={onContinue}>{touring ? 'Show me around' : 'Got it'}<span aria-hidden="true"> →</span></button>
   </div>
  </div>
 </div>;
}
