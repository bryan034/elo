import type { MetadataRoute } from 'next';
import { guidePath, guides } from '@/features/guides/catalogue';
import { SITE_URL } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
 return [
  { url: `${SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
  ...guides.map(guide => ({ url: SITE_URL + guidePath(guide) })),
  { url: `${SITE_URL}/terms`, changeFrequency: 'monthly', priority: 0.3 },
  { url: `${SITE_URL}/privacy`, changeFrequency: 'monthly', priority: 0.3 },
 ];
}
