import type { MetadataRoute } from 'next';
import { resolveAppUrl } from '@/lib/app-url';
import { LEGAL_PAGES, published } from '@/lib/marketing/legal';

/** The public pages. A legal page joins when its text is published. Add a page when it exists. */
export default function sitemap(): MetadataRoute.Sitemap {
  const url = resolveAppUrl() || 'http://localhost:3000';
  const legal = LEGAL_PAGES.filter(published).map((p) => p.href);
  return ['/', '/pricing', ...legal].map((path) => ({ url: new URL(path, url).href }));
}
