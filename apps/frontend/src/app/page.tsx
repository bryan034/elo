import { headers } from 'next/headers';
import { EntryPage, questions } from '@/features/landing/entry-page';
import { LandingIntro } from '@/features/landing/landing-intro';
import '@/features/landing/landing.css';
import { publicMetadata, OG_IMAGE_PATH, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';

export const metadata = publicMetadata('/', SITE_TITLE, SITE_DESCRIPTION);

const structuredData = {
 '@context': 'https://schema.org',
 '@graph': [
  {
   '@type': 'Organization',
   name: SITE_NAME,
   url: SITE_URL,
   logo: `${SITE_URL}/brand/elo-app-icon.svg`,
  },
  {
   '@type': 'WebApplication',
   name: SITE_NAME,
   url: SITE_URL,
   applicationCategory: 'EducationalApplication',
   operatingSystem: 'Web',
   areaServed: 'SG',
   description: SITE_DESCRIPTION,
   image: `${SITE_URL}${OG_IMAGE_PATH}`,
  },
  {
   '@type': 'FAQPage',
   mainEntity: questions.map(([name, text]) => ({
    '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text },
   })),
  },
 ],
};

export default async function Page() {
 const nonce = (await headers()).get('x-nonce') || undefined;
 const jsonLd = JSON.stringify(structuredData).replace(/</g, '\\u003c');
 return <>
  <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonLd }} />
  <LandingIntro nonce={nonce}/>
  <EntryPage/>
 </>;
}
