'use client';

import { useEffect, useRef } from 'react';
import '@/styles/premium-welcome.css';

export function PremiumWelcome({ name, touring, onContinue }: { name: string; touring: boolean; onContinue: () => void }) {
 const close = useRef<HTMLButtonElement>(null);
 const button = useRef<HTMLButtonElement>(null);
 useEffect(() => { button.current?.focus(); }, []);
 return <div className="premium-dialog-veil">
  <div className="premium-welcome" role="dialog" aria-modal="true" aria-labelledby="premium-welcome-title" aria-describedby="premium-welcome-description"
   onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onContinue(); }
    if (event.key === 'Tab') { event.preventDefault(); (document.activeElement === button.current ? close : button).current?.focus(); }
   }}>
   <button ref={close} type="button" className="premium-welcome-close" aria-label="Close" onClick={onContinue}>×</button>
   <div className="premium-welcome-hero">
    <img src="/brand/pip-the-sprout.svg?pose=thank-you#thank-you" alt="Pip holding a thank you sign" width={200} height={200} />
   </div>
   <div className="premium-welcome-body">
    <h2 id="premium-welcome-title">Thank you, <em>{name}.</em></h2>
    <div id="premium-welcome-description">
     <p>Thanks for using elo and for sharing your feedback. Your support is greatly appreciated!</p>
     <p>You now have <strong>Premium</strong> until further changes. Enjoy!</p>
    </div>
    <div className="premium-welcome-note"><strong>You won’t be charged automatically.</strong>We’ll notify you before your free Premium trial ends.</div>
    <button ref={button} type="button" className="premium-welcome-next" onClick={onContinue}>{touring ? 'Show me around' : 'Start exploring'}<span aria-hidden="true"> →</span></button>
   </div>
  </div>
 </div>;
}
