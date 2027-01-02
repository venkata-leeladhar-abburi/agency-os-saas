import type { Instrumentation } from 'next';
import { reportServerError } from './lib/telemetry/error-report';

/**
 * Every error the server didn't handle. Next logs it in full on the server; the scrubbed report
 * for Sentry carries the same digest, so the two can be matched. Off without SENTRY_DSN.
 */
export const onRequestError: Instrumentation.onRequestError = (error, _request, context) =>
  reportServerError(error, { route: context.routePath, during: context.routeType });
