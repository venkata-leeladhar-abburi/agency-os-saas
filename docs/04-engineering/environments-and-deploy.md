# Environments and deployment

## Environments

| Environment | App | Database | Payments | Who uses it |
| --- | --- | --- | --- | --- |
| Local / Claude Code session | `pnpm dev` | Supabase CLI (Docker) if available; otherwise the **dev** Supabase project | Razorpay test mode | Development |
| Preview | Vercel preview per pull request | Dev Supabase project (or Supabase branching once on a paid plan) | Test mode | Founder reviews, e2e in CI |
| Production | Vercel production (`main`) | Production Supabase project, Mumbai region | Live mode after G3 | Agencies and clients |

Production data is never copied to dev or preview. Sample and test data only.

## Setup the founder does once (Claude gives step-by-step instructions when it reaches each milestone)

1. **GitHub:** the `agency-os-app` repository (this pack at the root), with branch protection on `main` (CI must pass).
2. **Vercel:** import the repository; root `apps/web`; framework Next.js; add the env vars below for Preview and Production.
3. **Supabase:** two projects, `agency-os-dev` and `agency-os-prod`, region **South Asia (Mumbai)**; enable Google and email auth; add the site URLs and redirect URLs for preview and production.
4. **Razorpay:** test keys now; live keys and KYC before G3; a webhook pointing to `/api/webhooks/razorpay` with its secret.
5. **Resend:** verify the sending domain (SPF, DKIM, DMARC).
6. **Inngest, PostHog, Sentry, Upstash:** create projects and add keys.
7. **Claude Code cloud environment** for this repo:
   - **Network access:** allow the hosts the build needs, for example the npm registry, `*.supabase.co`, `api.razorpay.com`, `api.resend.com`, `*.inngest.com`, `*.posthog.com`, `*.sentry.io`, `*.upstash.io`, `fonts.googleapis.com` and `fonts.gstatic.com`. Change it from the cloud environment menu in the session's title bar → Edit → Network access (steps: https://code.claude.com/docs/en/cloud-environments#network-access).
   - **Secrets:** add the **dev and test** keys (never production keys) in the same Edit screen as environment variables or network secrets, using the names below. Never paste a key into the chat.
   - **Setup script (optional):** `corepack enable && pnpm install` so each session starts ready.

## Environment variables

Listed in `.env.example` with no values. "Public" means it is safe in the browser.

| Name | Where | Public | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | all | yes | Base URL for links in emails and PDFs |
| `NEXT_PUBLIC_SUPABASE_URL` | all | yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | all | yes | Supabase anon key (RLS applies) |
| `SUPABASE_SERVICE_ROLE_KEY` | server | no | Jobs and webhooks only |
| `DATABASE_URL` | server | no | Pooled Postgres connection for Drizzle |
| `DATABASE_URL_DIRECT` | CI, migrations | no | Direct connection for migrations |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | server | no | One Stop's account (Agency OS subscriptions) |
| `RAZORPAY_WEBHOOK_SECRET` | server | no | Verifies webhooks |
| `APP_ENCRYPTION_KEY` | server | no | Wraps agencies' stored third-party keys (Vault) |
| `RESEND_API_KEY` | server | no | Email |
| `EMAIL_FROM` | server | no | Sender, for example `Agency OS <hello@…>` |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | server | no | Jobs |
| `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_POSTHOG_HOST` | server | yes | Usage analytics, off without the key. The host defaults to PostHog's EU cloud, `https://eu.i.posthog.com`. Read when the server runs, so setting them needs no new build |
| `SENTRY_DSN` / `SENTRY_AUTH_TOKEN` | server, CI | no | Error reports, off without the DSN. The DSN holds the project's region: make the project in the EU. The token (source maps upload) isn't used yet |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | server | no | Rate limits |
| `LINK_SIGNING_SECRET` | server | no | Keys the pay links (HMAC), so the invoice page can show its link while only a hash is stored. At least 32 random characters, for example `openssl rand -hex 32`; changing it breaks every pay link sent so far |
| `NEXT_PUBLIC_TWO_FACTOR` | client | no | `true` lets people set up two-factor login (authenticator app) in Settings, Your profile (D-071). Leave `false` until it has been checked against the Supabase project, where TOTP must be enabled under Authentication, Multi-factor. People who already have it are asked for their code either way |

## CI/CD (GitHub Actions)

- **On pull request:** install (pnpm cache) → lint → typecheck → unit and component tests → token check → start Postgres (Supabase CLI) → migrations → RLS tests → build → Playwright smoke and axe against the Vercel preview → Lighthouse CI on three pages.
- **On merge to main:** run migrations against production (`DATABASE_URL_DIRECT`, only after the founder enables it at G3), then Vercel deploys production.
- **Nightly:** full e2e suite against preview, dependency audit.
- Migrations are forward-only and backward compatible with the previous app version (deploy order: migrate, then app).

## Releases

- Trunk-based: small PRs to `main`; unfinished features behind PostHog feature flags.
- Production deploys only after G3 (beta). Before that, production can stay empty or show the waitlist.
- Each release gets a changelog entry in the app (Help → What's new), written for users.
- Rollback: Vercel instant rollback for the app; migrations are written so the previous app version still works.

## Domains

To decide (open question). Suggested shape: marketing at the root domain, the app at `app.`, the client portal at `portal.` (and later on an agency's own domain in R5), emails from a subdomain such as `mail.`.

## Monitoring and support

- Sentry alerts to the founder's email; PostHog dashboards from `../02-product/metrics.md`.
- A status page and an in-app support chat are added before G4.
- Weekly: review errors, slow queries (Supabase advisors), failed jobs and webhook errors.

## Where the app runs (D-075)

Vercel Functions run in Mumbai (`bom1`), set in `apps/web/vercel.json`, because the Supabase database and pooler are in Mumbai (`ap-south-1`). Without it Vercel defaults to Washington DC (`iad1`), and every database call crosses the world: measured at about 0.4 to 0.6 s for `/api/health` against about 0.2 s for a page with no database call, and a page that makes several calls in a row multiplies it. After a deploy, `x-vercel-id` on a response should start with `bom1`. If a plan can't use Mumbai, the setting is under Settings, Functions, Function Region.

## Deploying to Vercel (checklist)

**Project settings:** framework Next.js; Root Directory `apps/web` with "Include source files outside of the Root Directory" on; Node.js 22.x (pinned in `engines`); production branch `main`; function region Mumbai (set in `apps/web/vercel.json`, D-075).

**Variables** (Production and Preview unless noted): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (secret), `DATABASE_URL` (the pooled, port 6543 string), `LINK_SIGNING_SECRET` (secret), `RESEND_API_KEY` (secret) and `EMAIL_FROM` once the sending domain is verified.
- `NEXT_PUBLIC_APP_URL`: the real domain on Production. Leave it unset on Preview; links then use that deployment's own address.
- `DB_POOL_MAX`: optional. The default is 3 connections per instance on Vercel, 5 elsewhere.
- `EXAMPLE_MODE` must be unset or `false` in production: it skips sign-in.
- `PROTOTYPE_PUBLIC=1` shows `/prototype` on the production domain (D-076); `PROTOTYPE=off` hides it everywhere.
- Not needed on Vercel: `DATABASE_URL_DIRECT` (only the migrate workflow), `NEXT_PUBLIC_GOOGLE_AUTH`.

**Supabase, Authentication:** Site URL is the production domain; Redirect URLs include `https://<domain>/**`, the preview pattern `https://*-<team-slug>.vercel.app/**` and `http://localhost:3000/**`. Set Email OTP Expiration to 600 s, and Custom SMTP with Resend so sign-in emails reach everyone.

**After a deploy:** `/api/health` returns `ok`; a response's `x-vercel-id` has `bom1` in it.

