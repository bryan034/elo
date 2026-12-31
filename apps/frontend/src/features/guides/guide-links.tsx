import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { guidePath, guides } from './catalogue';
import type { Guide } from './types';
import './guide-links.css';

export function GuideLinks({ current }: { current?: Guide }) {
 return <section className="guide-links" id="guides" tabIndex={-1} aria-labelledby="guides-title">
  <div className="landing-width">
   <h2 id="guides-title">{current ? 'More career guides' : 'Singapore career guides'}</h2>
   <ul>{guides.filter(guide => guide !== current).map(guide => <li key={guide.slug}>
    <Link href={guidePath(guide)} prefetch={false}>
     {guide.title}<Icon name="arrow"/>
    </Link>
   </li>)}</ul>
  </div>
 </section>;
}
