'use client';
import Link from 'next/link';
import { BrandLogo } from '@/components/ui/brand-logo';
import { useProfile } from '@/features/profile/profile-provider';
import { LEGAL_CONTACT, legalDocuments, type LegalDocumentId } from './documents';
import { LegalDocument, LegalVersionLine } from './legal-document';
import '@/styles/legal.css';

export function LegalPage({ doc }: { doc: LegalDocumentId }) {
 const { legalVersions } = useProfile();
 const other = doc === 'terms' ? 'privacy' : 'terms';
 return <div className="legal-page">
  <header className="legal-page-header"><Link href="/" className="brand" aria-label="Elo home"><BrandLogo/></Link></header>
  <main className="legal-page-main">
   <div className="legal-title"><h1>{legalDocuments[doc].title}</h1><span className="legal-beta">Beta</span></div>
   <LegalVersionLine version={legalVersions?.[`${doc}_version`]}/>
   <LegalDocument doc={doc} heading="h2"/>
   <footer className="legal-page-foot">
    <Link className="legal-link" href={`/${other}`}>{legalDocuments[other].title}</Link>
    <a className="legal-link" href={`mailto:${LEGAL_CONTACT}`}>Contact {LEGAL_CONTACT}</a>
   </footer>
  </main>
 </div>;
}
