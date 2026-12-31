import type { MetadataRoute } from 'next';
import { resolveAppUrl } from '@/lib/app-url';

/** The public pages. Add a page here when it exists. */
export default function sitemap(): MetadataRoute.Sitemap {
  const url = resolveAppUrl() || 'http://localhost:3000';
  return ['/', '/pricing'].map((path) => ({ url: new URL(path, url).href }));
}
