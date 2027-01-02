import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorEvent, parseDsn, reportServerError, sendProblem } from './error-report';
import { errorCode, scrubMessage, scrubStack, scrubType } from './scrub';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('what an error message may say', () => {
  it.each([
    ['Client Kite & Co not found', 'Client … not found'],
    ['Kiran Kumar is not allowed', '… is not allowed'],
    ['kiran kumar has no access', '… has no access'],
    ['Payment of ₹4,86,000 failed for Acme Labs', '… of … failed for …'],
    ['amount 47200.50 is over the limit', '… is over the limit'],
    ['No account for kiran@kite.in', 'No … for …'],
    ['fetch failed: https://app.example/pay/Zk3xSecret?c=1', 'fetch failed: …'],
    ['GET /pay/Zk3xSecret 404', '…'],
    ['GSTIN 37AAAAA0000A1Z5 is invalid', '… is invalid'],
    ['call +91 90149 52056', 'call …'],
    ['రవి not found', '… not found'],
  ])('%s → %s', (message, expected) => {
    expect(scrubMessage(message)).toBe(expected);
  });

  it('keeps the words that say what went wrong', () => {
    expect(scrubMessage("Cannot read properties of undefined (reading 'kite')")).toBe(
      'Cannot read properties of undefined (reading …)',
    );
    expect(scrubMessage('Failed to fetch')).toBe('Failed to fetch');
    expect(scrubMessage('Unexpected token in JSON at position 0')).toBe(
      'Unexpected token in JSON at position …',
    );
  });

  it('drops a database query’s values', () => {
    const message =
      'Failed query: insert into "leads" ("name","email") values ($1,$2)\nparams: Kite & Co,kiran@kite.in,8000000';
    const said = scrubMessage(message);
    expect(said).not.toMatch(/kite|kiran|8000000|leads/i);
    expect(said).toMatch(/^Failed query: insert into/);
  });

  it('keeps React’s error number and not the page text after it', () => {
    expect(
      scrubMessage(
        'Minified React error #418; visit https://react.dev/errors/418?args[]=Kite%20%26%20Co',
      ),
    ).toBe('Minified React error #418');
  });

  it('only accepts names that look like an error’s class', () => {
    expect(scrubType('TypeError')).toBe('TypeError');
    expect(scrubType('PostgresError')).toBe('PostgresError');
    expect(scrubType('Kite & Co')).toBe('Error');
    expect(scrubType(undefined)).toBe('Error');
  });

  it('finds a database or network code on what caused the error', () => {
    expect(errorCode({ cause: { cause: { code: '23505' } } })).toBe('23505');
    expect(errorCode({ code: 'ECONNREFUSED' })).toBe('ECONNREFUSED');
    expect(errorCode({ code: 'kite-and-co' })).toBeUndefined();
    expect(errorCode('text')).toBeUndefined();
  });
});

describe('the stack', () => {
  it('keeps places in the code, oldest first, from Chrome, Node, Firefox and Safari', () => {
    const frames = scrubStack(
      [
        'Error: Kite & Co not found',
        '    at findClient (/var/task/apps/web/.next/server/chunks/12.js:4:210)',
        '    at async Object.run (/var/task/node_modules/next/dist/server.js:1:2)',
        '    at https://app.example/_next/static/chunks/a1.js?dpl=kite:3:9',
        'render@https://app.example/_next/static/chunks/b2.js:5:7',
        '    at node:internal/process/task_queues:105:5',
      ].join('\n'),
    );
    expect(frames).toEqual([
      { filename: 'node:internal/process/task_queues', lineno: 105, colno: 5, in_app: false },
      {
        filename: '_next/static/chunks/b2.js',
        function: 'render',
        lineno: 5,
        colno: 7,
        in_app: true,
      },
      { filename: '_next/static/chunks/a1.js', lineno: 3, colno: 9, in_app: true },
      {
        filename: 'node_modules/next/dist/server.js',
        function: 'Object.run',
        lineno: 1,
        colno: 2,
        in_app: false,
      },
      {
        filename: 'apps/web/.next/server/chunks/12.js',
        function: 'findClient',
        lineno: 4,
        colno: 210,
        in_app: true,
      },
    ]);
  });
  it('leaves out a page’s address, and a message written to look like a place', () => {
    expect(scrubStack('    at https://app.example/pay/Zk3xSecret:1:1')).toEqual([]);
    expect(scrubStack('Error: x\n  at Kite and Co (x:1:1)')).toEqual([]);
  });
});

describe('a report', () => {
  const secrets = /kite|kiran|secret|4,86,000|203\.0|one-stop/i;

  it('holds only what was put in it, scrubbed', () => {
    const event = errorEvent({
      where: 'server',
      type: 'TypeError',
      message: 'Invoice for Kite & Co, ₹4,86,000, kiran@kite.in',
      stack: 'x\n at pay (/var/task/apps/web/.next/server/app/pay.js:1:2)',
      route: '/pay/[token]',
      during: 'render',
      digest: '123456',
      code: '23505',
    });
    expect(JSON.stringify(event)).not.toMatch(secrets);
    expect(Object.keys(event).sort()).toEqual(
      'environment event_id exception level platform sdk tags timestamp transaction'.split(' '),
    );
    expect(event.tags).toEqual({
      where: 'server',
      route: '/pay/[token]',
      during: 'render',
      digest: '123456',
      code: '23505',
    });
  });

  it('refuses a route or a digest that isn’t one', () => {
    const event = errorEvent({
      where: 'browser',
      type: 'Error',
      message: '',
      route: '/pay/x?email=kiran@kite.in',
      digest: 'Kiran Kumar',
    });
    expect(event.tags).toEqual({ where: 'browser' });
  });

  it('reads a DSN, in the EU or anywhere, and refuses what isn’t one', () => {
    expect(parseDsn('https://abc@o1.ingest.de.sentry.io/42')).toEqual({
      key: 'abc',
      url: 'https://o1.ingest.de.sentry.io/api/42/envelope/',
    });
    expect(parseDsn('https://abc@errors.example/sentry/42')?.url).toBe(
      'https://errors.example/sentry/api/42/envelope/',
    );
    for (const bad of [undefined, '', 'nonsense', 'https://o1.sentry.io/42', 'https://a@b.c/x'])
      expect(parseDsn(bad)).toBeNull();
  });

  it('sends nothing without a DSN', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('SENTRY_DSN', '');
    await reportServerError(new Error('x'));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends an envelope, and never fails when Sentry does', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('SENTRY_DSN', 'https://abc@o1.ingest.de.sentry.io/42');
    await expect(
      sendProblem({ where: 'browser', type: 'Error', message: 'Kite & Co' }),
    ).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://o1.ingest.de.sentry.io/api/42/envelope/');
    expect(init.headers['X-Sentry-Auth']).toContain('sentry_key=abc');
    const lines = String(init.body)
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toEqual({ type: 'event' });
    expect(lines[0].event_id).toBe(lines[2].event_id);
    expect(init.body).not.toMatch(secrets);
  });
});
