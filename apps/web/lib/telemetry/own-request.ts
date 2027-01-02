/**
 * A small text body sent by one of this site's own pages, or null. Both reporting routes are
 * open to anyone, so they read nothing that came from another site or is longer than it needs.
 */
export async function ownBody(request: Request, maxBytes: number): Promise<string | null> {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return null;
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  try {
    if (!origin || new URL(origin).host !== host) return null;
  } catch {
    return null;
  }
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) return null;
  const text = await request.text();
  return text && text.length <= maxBytes ? text : null;
}
