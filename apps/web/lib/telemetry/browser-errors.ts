// Sends errors from the page to this site's own /api/errors, which scrubs them. At most five
// for each page load, and each one once.

const sent = new Set<string>();
let on = false;

/** Called once, before the page becomes interactive. The root layout says whether it's on. */
export function watchErrors() {
  on = document.documentElement.dataset.errorReports === 'on';
  if (!on) return;
  addEventListener('error', (e) => reportProblem(e.error ?? { message: e.message }));
  addEventListener('unhandledrejection', (e) => reportProblem(e.reason));
}

/** Also called by the error pages: React hands them the error, so the window never sees it. */
export function reportProblem(error: unknown) {
  const e = (error && typeof error === 'object' ? error : { message: String(error) }) as Partial<
    Error & { digest: string }
  >;
  // An error with a digest happened on the server, which has reported it already.
  if (!on || e.digest || sent.size >= 5) return;
  const key = `${e.name}${e.message}`;
  if (sent.has(key)) return;
  sent.add(key);
  navigator.sendBeacon(
    '/api/errors',
    JSON.stringify({
      type: e.name,
      message: e.message?.slice(0, 1_000),
      stack: e.stack?.slice(0, 8_000),
      path: location.pathname,
    }),
  );
}
