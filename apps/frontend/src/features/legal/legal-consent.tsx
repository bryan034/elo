'use client';
import { useId, useState, type ReactNode } from 'react';
import { legalDocuments, type LegalDocumentId } from './documents';
import { LegalDialog } from './legal-dialog';

export type Consent = Record<LegalDocumentId, boolean>;
export const NO_CONSENT: Consent = { terms: false, privacy: false };

export function LegalConsent({ value, onChange, marketing, disabled }: {
 value: Consent;
 onChange: (value: Consent) => void;
 marketing?: { checked: boolean; onChange: (checked: boolean) => void };
 disabled?: boolean;
}) {
 const id = useId();
 const [reading, setReading] = useState<LegalDocumentId | null>(null);
 const link = (doc: LegalDocumentId) => <button type="button" className="legal-link" aria-haspopup="dialog"
  onClick={event => { event.currentTarget.focus(); setReading(doc); }}>{legalDocuments[doc].title} <span aria-hidden="true">↗</span></button>;
 const row = (doc: LegalDocumentId, text: ReactNode) => {
  return <label className={`legal-row required${value[doc] ? ' done' : ''}`}>
   <input type="checkbox" checked={value[doc]} disabled={disabled} onChange={event => onChange({ ...value, [doc]: event.target.checked })}
    aria-labelledby={`${id}-${doc}`}/>
   <span id={`${id}-${doc}`} className="legal-row-text">{text}</span>
  </label>;
 };
 return <div className="legal-consent">
  {row('terms', <>I am 13 or older and agree to the {link('terms')}. If I’m under 18, a parent or guardian agrees.</>)}
  {row('privacy', <>I have read the {link('privacy')} and consent to elo using my data as it describes.</>)}
  {marketing && <label className="legal-row">
   <input type="checkbox" checked={marketing.checked} disabled={disabled} onChange={event => marketing.onChange(event.target.checked)}/>
   <span>Email me elo news and offers <span className="legal-optional">(optional)</span></span>
  </label>}
  {reading && <LegalDialog doc={reading} onClose={() => setReading(null)}/>}
 </div>;
}
