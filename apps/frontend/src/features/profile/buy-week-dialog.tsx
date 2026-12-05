"use client";
import { useEffect, useRef, useState } from 'react';
import { openPremium } from '@/lib/api/premium';

const MAX_WEEKS = 24;

const benefits = [
  'A full task breakdown for any week',
  'Weeks stay until you use them',
  'One-time payment',
];

export function BuyWeekDialog({ initiallyOpen }: { initiallyOpen: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [quantity, setQuantity] = useState(2);

  useEffect(() => {
    if (initiallyOpen && !dialog.current?.open) dialog.current?.showModal();
  }, [initiallyOpen]);

  function show() {
    setQuantity(2);
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
  }

  return <>
    <button type="button" className="profile-usage-buy" onClick={show}>+ Buy a week</button>
    <dialog ref={dialog} className="premium-dialog buy-week-dialog" aria-labelledby="buy-week-heading" aria-describedby="buy-week-description">
      <button type="button" className="premium-dialog-close" aria-label="Close" onClick={close} autoFocus>×</button>
      <h2 id="buy-week-heading">Plan another week <em>right now.</em></h2>
      <p id="buy-week-description" className="premium-dialog-sub">Buy extra weeks to unlock their task breakdown without waiting another month!</p>

      <div className="buy-week-quantity">
        <div><strong>Extra weeks</strong><p id="buy-week-unavailable">Purchasing coming soon</p></div>
        <div className="buy-week-stepper" role="group" aria-label="Number of weeks">
          <button type="button" aria-label="Remove one week" disabled={quantity === 1} onClick={() => setQuantity(quantity - 1)}>−</button>
          <output aria-label="Selected weeks">{quantity}</output>
          <button type="button" aria-label="Add one week" disabled={quantity === MAX_WEEKS} onClick={() => setQuantity(quantity + 1)}>+</button>
        </div>
      </div>

      <ul className="buy-week-benefits">
        {benefits.map(benefit => <li key={benefit}><span className="premium-mark yes" aria-hidden="true">✓</span>{benefit}</li>)}
      </ul>
      <div className="buy-week-alternative">
        <span>Planning every week? Premium unlocks them all.</span>
        <button type="button" className="text-link" onClick={() => { close(); openPremium('plan'); }}>See Premium →</button>
      </div>
      <div className="premium-dialog-actions">
        <button type="button" className="premium-dialog-later" onClick={close}>Not now</button>
        <button type="button" className="premium-dialog-upgrade" disabled aria-describedby="buy-week-unavailable">
          Buy {quantity} {quantity === 1 ? 'week' : 'weeks'}<span aria-hidden="true">→</span>
        </button>
      </div>
    </dialog>
  </>;
}
