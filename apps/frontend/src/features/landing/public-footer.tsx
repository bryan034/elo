import Link from 'next/link';
import { SectionLink } from './section-link';

export function PublicFooter() {
 return <footer className="landing-width">
  <SectionLink href="#top">Back to top</SectionLink>
  <nav aria-label="Legal"><Link href="/terms" prefetch={false}>Terms of Service</Link><Link href="/privacy" prefetch={false}>Privacy Policy</Link></nav>
 </footer>;
}
