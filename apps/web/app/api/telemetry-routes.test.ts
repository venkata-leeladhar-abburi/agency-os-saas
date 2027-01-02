import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimits } from '@/lib/rate-limit';
import { ANALYTICS_COOKIE, writeAnswer } from '@/lib/telemetry/consent';

const answer = writeAnswer(true, '0b9f3c1e-1111-4222-8333-444455556666');
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === ANALYTICS_COOKIE ? { value: answer } : undefined),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9' }),
}));
vi.mock('next/server', () => ({ after: (run: () => unknown) => run() }));
const events = await import('./events/route');
const errors = await import('./errors/route');

const fetch = vi.fn();
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('https://app.example/api/x', {
    method: 'POST',
    body,
    headers: { host: 'app.example', origin: 'https://app.example', ...headers },
  });

beforeEach(() => {
  resetRateLimits();
  fetch.mockReset().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubEnv('SENTRY_DSN', 'https://abc@o1.ingest.de.sentry.io/42');
});

describe('the reporting routes', () => {
  it('always answer 204, and pass on a page and an error from this site', async () => {
    expect((await events.POST(post('/pricing'))).status).toBe(204);
    expect((await errors.POST(post('{"type":"TypeError","path":"/pay/Zk3x"}'))).status).toBe(204);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]![1].body).toContain('/pay/[token]');
    expect(fetch.mock.calls[1]![1].body).not.toMatch(/Zk3x|203\.0/);
  });
  it('ignore other sites, oversized bodies and nonsense', async () => {
    const other = { origin: 'https://elsewhere.example' };
    await events.POST(post('/pricing', other));
    await events.POST(post('/pricing', { 'sec-fetch-site': 'cross-site' }));
    await events.POST(post('not a path'));
    await events.POST(post(`/${'x'.repeat(3_000)}`));
    await errors.POST(post('{}', other));
    await errors.POST(post('{'));
    await errors.POST(post('null'));
    await errors.POST(post(`{"message":"${'x'.repeat(40_000)}"}`));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('do nothing while their key is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    vi.stubEnv('SENTRY_DSN', '');
    await events.POST(post('/pricing'));
    await errors.POST(post('{"type":"Error"}'));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('stop passing on errors from one network after 30 in ten minutes', async () => {
    for (let i = 0; i < 40; i++) await errors.POST(post('{"type":"Error"}'));
    expect(fetch).toHaveBeenCalledTimes(30);
  });
});
