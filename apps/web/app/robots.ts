import type { MetadataRoute } from 'next';
import { resolveAppUrl } from '@/lib/app-url';

/**
 * Search engines read the public pages of the real site. Previews and local copies stay out.
 * Client links (proposals, invoices, invites, portals) aren't listed here: they carry a noindex
 * tag, which a search engine can only obey if it may open the page.
 */
export default function robots(): MetadataRoute.Robots {
  const url = resolveAppUrl();
  if (!url || (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production'))
    return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/w/', '/home', '/setup', '/api/'] },
    sitemap: `${url}/sitemap.xml`,
  };
}
