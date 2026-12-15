import { LEGAL_CONTACT } from './documents';
import '@/styles/legal.css';

export function LegalLinks() {
 return <p className="legal-links">
  <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
  <span aria-hidden="true">·</span>
  <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>
  <span aria-hidden="true">·</span>
  <a href={`mailto:${LEGAL_CONTACT}`}>Contact</a>
 </p>;
}
