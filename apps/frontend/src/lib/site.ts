import type { Metadata } from 'next';

export const SITE_URL = 'https://elocareers.com';
export const SITE_NAME = 'elo';
export const SITE_TITLE = 'Career Planning & Skills Gap Analysis in Singapore';
export const SITE_DESCRIPTION =
 'Explore careers, compare your CV against job requirements, identify missing skills, and build a personalised learning roadmap in Singapore with elo.';
export const OG_IMAGE_PATH = '/brand/elo-og.png';
export const NOINDEX_ROBOTS: Metadata['robots'] = { index: false, follow: false };

export function publicMetadata(path: string, title: string, description: string, type: 'website' | 'article' = 'website'): Metadata {
 const fullTitle = path === '/' ? `${SITE_NAME} · ${title}` : `${title} · ${SITE_NAME}`;
 return {
  title: { absolute: fullTitle },
  description,
  alternates: { canonical: path },
  openGraph: {
   type,
   locale: 'en_SG',
   url: path,
   siteName: SITE_NAME,
   title: fullTitle,
   description,
   images: [{ url: OG_IMAGE_PATH, width: 1200, height: 630, alt: 'Career planning and skills gap analysis in Singapore with elo' }],
  },
  twitter: {
   card: 'summary_large_image',
   title: fullTitle,
   description,
   images: [OG_IMAGE_PATH],
  },
 };
}
