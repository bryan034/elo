'use client';

import { useEffect, useRef } from 'react';
import '@/styles/premium-welcome.css';

type Props = { version: 'uat' | 'thanks'; name: string; touring: boolean; onContinue: () => void };

export function PremiumWelcome({ version, name, touring, onContinue }: Props) {
 const dialog = useRef<HTMLDivElement>(null);
 const button = useRef<HTMLButtonElement>(null);
 const uat = version === 'uat';
 useEffect(() => { button.current?.focus(); }, []);
 return <div className="premium-dialog-veil">
  <div ref={dialog} className="premium-welcome" role="dialog" aria-modal="true" aria-labelledby="premium-welcome-title" aria-describedby="premium-welcome-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onContinue(); }
    if (event.key === 'Tab') {
     event.preventDefault();
     const buttons = Array.from(dialog.current!.querySelectorAll('button'));
     buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length].focus();
    }
   }}>
   {uat ? <div className="premium-welcome-hero">
    <img src="/brand/pip-the-sprout.svg?pose=blow-kiss#blow-kiss" alt="Pip blowing a kiss" width={168} height={168} />
    <p>Thank you! <span aria-hidden="true">💚</span></p>
   </div> : <>
    <button type="button" className="premium-welcome-close" aria-label="Close" onClick={onContinue}>×</button>
    <div className="premium-welcome-hero">
     <img className="premium-welcome-sign" src="/brand/pip-the-sprout.svg?pose=thank-you#thank-you" alt="Pip holding a thank you sign" width={200} height={200} />
    </div>
   </>}
   <div className="premium-welcome-body">
    <h2 id="premium-welcome-title">Thank you, <em>{name}.</em></h2>
    <div id="premium-welcome-description">
     {uat ? <p>Thanks for doing our UAT. Your feedback helps us build elo. You now have <strong>Premium</strong> until payment is required.</p> : <>
      <p>Thanks for using elo and for sharing your feedback. Your support is greatly appreciated!</p>
      <p>You now have <strong>Premium</strong> until further changes. Enjoy!</p>
     </>}
    </div>
    <div className="premium-welcome-note">
     <strong>You won’t be charged automatically.</strong>
     {uat ? 'We’ll notify you first, before any payment is required.' : 'We’ll notify you before your free Premium trial ends.'}
    </div>
    <button ref={button} type="button" className="premium-welcome-next" onClick={onContinue}>{touring ? 'Show me around' : uat ? 'Got it' : 'Start exploring'}<span aria-hidden="true"> →</span></button>
   </div>
  </div>
 </div>;
}
