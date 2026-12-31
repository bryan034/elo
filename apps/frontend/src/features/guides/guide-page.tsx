import { headers } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Markdown from 'react-markdown';
import { BrandLogo } from '@/components/ui/brand-logo';
import { Icon } from '@/components/ui/icon';
import { PublicFooter } from '@/features/landing/public-footer';
import { SectionLink } from '@/features/landing/section-link';
import { OG_IMAGE_PATH, publicMetadata, SITE_NAME, SITE_URL } from '@/lib/site';
import { guidePath, guides } from './catalogue';
import { GuideLinks } from './guide-links';
import { PlanSpread } from './plan-spread';
import type { Guide } from './types';
import '@/features/landing/landing.css';
import './guide-page.css';

export function findGuide(section: Guide['section'], slug: string) {
 return guides.find(guide => guide.section === section && guide.slug === slug) ?? notFound();
}

export function guideMetadata(guide: Guide) {
 return publicMetadata(guidePath(guide), guide.title, guide.description, 'article');
}

function Prose({ children }: { children: string }) {
 return <Markdown skipHtml allowedElements={['h2', 'p', 'a', 'strong', 'em', 'ol', 'li']}>
  {children}
 </Markdown>;
}

export async function GuidePage({ guide }: { guide: Guide }) {
 const { title, description, brief, introduction, example, exercise, invitation } = guide;
 const nonce = (await headers()).get('x-nonce') || undefined;
 const article = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: title,
  description,
  mainEntityOfPage: SITE_URL + guidePath(guide),
  inLanguage: 'en-SG',
  image: SITE_URL + OG_IMAGE_PATH,
  publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
 };
 return <div className="landing career-guide" id="top" tabIndex={-1}>
  <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(article).replace(/</g, '\\u003c') }}/>
  <SectionLink href="#start" className="skip-link">Skip to content</SectionLink>
  <header className="access-header landing-width">
   <Link href="/" aria-label="Elo home" prefetch={false}><BrandLogo/></Link>
   <nav aria-label="Site">
    <SectionLink href="#guides">More guides</SectionLink>
    <Link href="/login" prefetch={false}>Sign in</Link>
   </nav>
  </header>
  <main id="start" tabIndex={-1}>
   <article>
    <header className="guide-intro landing-width">
     <div>
      <h1>{title}</h1>
      <p>{description}</p>
      <SectionLink href="#example">See {example.name}’s plan<Icon name="arrow"/></SectionLink>
     </div>
     <aside className="guide-brief">
      <div>
       <strong>Sample job brief</strong>
       <p>{brief}</p>
      </div>
      <Image src="/brand/pip-the-sprout.svg?pose=working-still#working-still" alt="" width={160} height={160} loading="eager" unoptimized/>
     </aside>
    </header>
    <div className="guide-reading">
     <div className="guide-prose"><Prose>{introduction}</Prose></div>
    </div>
    <section className="plan-example" id="example" tabIndex={-1} aria-labelledby="example-title">
     <div className="landing-width">
      <h2 id="example-title">{example.name}’s first week</h2>
      <p className="plan-intro">In this fictional example, {example.background}</p>
      <PlanSpread example={example}/>
     </div>
    </section>
    <section className="guide-reading" aria-labelledby="exercise-title">
     <div className="guide-prose">
      <h2 id="exercise-title">{exercise.title}</h2>
      <p>{exercise.question}</p>
      <details>
       <summary>Check your answer</summary>
       <Prose>{exercise.answer}</Prose>
      </details>
     </div>
    </section>
    <section className="guide-invitation landing-width" aria-labelledby="invitation-title">
     <div>
      <h2 id="invitation-title">Build your own plan</h2>
      <p>{invitation} Free accounts have monthly usage limits.</p>
     </div>
     <div className="landing-actions"><Link href="/register" prefetch={false} className="btn pri">Create a free account</Link></div>
    </section>
   </article>
   <GuideLinks current={guide}/>
  </main>
  <PublicFooter/>
 </div>;
}
