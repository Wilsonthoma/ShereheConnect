# ShereheConnect

ShereheConnect is a web platform for discovering events, booking and paying for tickets, and managing event organizers in Kenya. The repository contains a Next.js web app, a NestJS API, a shared TypeScript package, Prisma database schema and migrations, and local infrastructure definitions.

> **Implementation status:** This README describes the current code, including known placeholders. Not every screen or endpoint exposed by the UI is a finished production feature; see [Known limitations](#known-limitations).

## Contents

- [System overview](#system-overview)
- [Features and roles](#features-and-roles)
- [Architecture](#architecture)
- [Web application routes](#web-application-routes)
- [API route guide](#api-route-guide)
- [Core workflows and business rules](#core-workflows-and-business-rules)
- [Technology and repository structure](#technology-and-repository-structure)
- [Requirements](#requirements)
- [Local setup](#local-setup)
- [Configuration](#configuration)
- [Database operations](#database-operations)
- [Development commands and tests](#development-commands-and-tests)
- [Deployment and security checklist](#deployment-and-security-checklist)
- [Known limitations](#known-limitations)
- [License](#license)

## System overview

The system has three main user roles:

1. **Attendee** — discovers public events, makes bookings, pays, and uses issued e-tickets.
2. **Organizer** — submits an organizer profile for review, creates and manages events, views bookings, and configures a payout destination.
3. **Administrator** — reviews events and organizer information, manages user status, examines payment/payout data, and views platform analytics.

The web app is served separately from the API. Browser requests use the API URL configured by `NEXT_PUBLIC_API_URL`. The API authenticates protected requests with bearer JWTs, applies role guards to privileged areas, validates DTO input through a global validation pipe, and uses Prisma to access PostgreSQL.

## Features and roles

### Public and attendee experience

- Public event discovery and event detail pages.
- Registration, login, email OTP verification and resend.
- Profile, notification, booking, ticket, and wishlist pages.
- Ticket booking and M-Pesa STK Push initiation.
- Booking payment status and ticket access.
- Booking cancellation and event-change flows where permitted by booking rules.
- Organizer check-in for tickets the organizer is authorized to scan.

### Organizer experience

- Organizer onboarding and KYC status/profile submission.
- Event create, edit, submit for review, cancel, duplicate, and attendee/booking views.
- Organizer payment-method management.
- Subscription plan and subscription views, plus STK subscription checkout.
- Payout summary, history, and payout destination selection.
- Organizer analytics and settings pages are present in the web app, but currently have placeholder content.
- Organizer payments currently display an empty state and are not a live transaction-history implementation.

### Administrator experience

- Dashboard and event review workflow.
- User management, account status changes, session revocation, and email verification actions.
- Organizer listing, KYC decisions, payment-method review, and suspension.
- Platform-wide analytics: gross confirmed ticket revenue, ticket quantity, live event count, active organizer count, booking conversion estimate, and top events.
- Payout list, monthly payout run, retry, reconciliation/manual completion, and payout setting management.
- Payment reconciliation access to C2B ledger and claims.
- Several admin navigation pages (for example audit logs, disputes, and support) exist in the frontend, but do not currently have corresponding dedicated API controllers in this repository.

Suspending an organizer restricts account access. It does not by itself cancel eligible confirmed ticket-sale earnings. Those bookings remain subject to normal settlement checks and are considered in the scheduled monthly payout cycle. Payouts still require a valid configured destination or administrative processing where applicable.

## Architecture

```text
Browser
  |
  +-- apps/web (Next.js App Router, React, TypeScript)
  |     +-- public event and attendee pages
  |     +-- organizer portal
  |     +-- admin portal
  |     +-- shared API client and auth state
  |
  +-- apps/api (NestJS)
        +-- auth and role guards
        +-- events, bookings, organizer, admin
        +-- M-Pesa payment and payout integrations
        +-- notifications and uploads
        +-- PrismaService
              |
              +-- PostgreSQL (Prisma schema and migrations)

infra/docker-compose.yml provides local PostgreSQL/PostGIS and Redis containers.
```

### API modules

| Module | Responsibility |
|---|---|
| `auth` | Registration, login, OTP verification, JWT refresh, profile/security routes |
| `events` | Public event discovery, organizer event management, admin review |
| `bookings` | Reservations, booking history, ticket check-in, booking changes, payment info |
| `payments` | STK/C2B payment handling and payment reconciliation |
| `payouts` | Monthly organizer settlements, B2C callbacks, payout admin operations |
| `organizer` | Organizer profile, KYC status, subscription overview, payment methods |
| `admin/users` | Admin user listing and status/session operations |
| `admin/organizers` | Organizer review, payment-method decisions, suspension |
| `admin/analytics` | Admin-only platform aggregates |
| `notifications` | Per-user notification listing and read state |
| `uploads` | Authenticated image/PDF uploads served from the API's uploads directory |

### Main database entities

The Prisma schema is the canonical data model. Its central entities include:

- **Identity:** `User`, `LoginSession`, and `Notification`.
- **Organizer:** `OrganizerProfile`, `PaymentMethod`, `SubscriptionPlan`, and `Subscription`.
- **Events and tickets:** `EventCategory`, `Event`, `EventReview`, `TicketTier`, `Booking`, `BookingChange`, and `ETicket`.
- **Payments and settlement:** `Payment`, `MpesaLedgerTransaction`, `PaymentClaim`, `PaymentVerificationAttempt`, `PaymentEvent`, `OrganizerPayout`, `PayoutLedgerEntry`, `PromoBalanceTransaction`, and `PlatformSetting`.
- **Operations:** `AuditLog`.

The schema defines the authoritative enums for account/KYC/event/booking/payment/ledger/settlement/payout/ticket states. Refer to the Prisma schema before writing queries or integrations; do not infer allowed states from UI labels.

Important states include event review/publication (`DRAFT`, `PENDING_APPROVAL`, `NEEDS_REVISION`, `APPROVED`, `LIVE`, `ONGOING`, `COMPLETED`, `CANCELLED`, `REJECTED`), booking/payment lifecycle states, settlement states, and payout states (`PENDING`, `PROCESSING`, `PENDING_REVIEW`, `COMPLETED`, `FAILED`, `REVERSED`, `MANUAL_REQUIRED`).

## Web application routes

Routes are defined under `apps/web/src/app`.

| Area | Routes |
|---|---|
| Public | `/`, `/about`, `/blog`, `/careers`, `/contact`, `/cookies`, `/customer-stories`, `/faq`, `/help`, `/privacy`, `/terms`, `/events`, `/events/[slug]`, `/organizers` |
| Authentication | `/login`, `/register`, `/verify-otp`, `/forgot-password`, `/reset-password` |
| Attendee | `/dashboard`, `/bookings`, `/bookings/[id]/pay`, `/bookings/[id]/change`, `/tickets`, `/wishlist`, `/notifications`, `/profile`, `/settings`, `/suspended` |
| Organizer | `/organizer/dashboard`, `/organizer/onboarding`, `/organizer/profile`, `/organizer/events`, `/organizer/events/new`, `/organizer/events/[id]`, `/organizer/events/[id]/edit`, `/organizer/events/[id]/attendees`, `/organizer/payments`, `/organizer/payouts`, `/organizer/subscription`, `/organizer/analytics`, `/organizer/settings` |
| Administrator | `/admin/dashboard`, `/admin/events`, `/admin/events/[id]`, `/admin/users`, `/admin/users/[id]`, `/admin/organizers`, `/admin/organizers/[id]`, `/admin/payments`, `/admin/payouts`, `/admin/analytics`, `/admin/subscriptions`, `/admin/settings`, `/admin/audit-logs`, `/admin/disputes`, `/admin/support` |

`[slug]` and `[id]` are dynamic route segments. Access to protected portals is checked in the frontend for navigation UX; authorization must also pass the API's JWT and role guards.

## API route guide

The API has no global `/api` prefix in the current bootstrap. Routes below are relative to the API origin, e.g. `http://localhost:3001`. Unless noted otherwise, protected routes require `Authorization: Bearer <access-token>`.

### Health/root

| Method | Route | Access | Purpose |
|---|---|---|---|
| `GET` | `/` | Public | Basic API response |

### Authentication — `/auth`

| Method | Route | Access | Purpose |
|---|---|---|---|
| `POST` | `/register` | Public, throttled | Register a user and send verification OTP |
| `POST` | `/login` | Public, throttled | Authenticate and issue tokens |
| `POST` | `/refresh` | Public, throttled | Refresh access token |
| `POST` | `/verify-otp` | Public, throttled | Verify email OTP |
| `POST` | `/resend-otp` | Public, throttled | Resend email OTP |
| `POST` | `/forgot-password` | Public, throttled | Password recovery request (placeholder; see limitations) |
| `POST` | `/reset-password` | Public, throttled | Reset password (placeholder; see limitations) |
| `GET` | `/me` | Authenticated | Current user profile |
| `PATCH` | `/profile` | Authenticated | Update profile |
| `POST` | `/change-password` | Authenticated | Change password (placeholder; see limitations) |
| `POST` | `/logout-all` | Authenticated | Revoke refresh-token session state |
| `GET` | `/sessions` | Authenticated | List active login sessions |

### Public events — `/events`

| Method | Route | Access | Purpose |
|---|---|---|---|
| `GET` | `/` | Public | List live events using event filters |
| `GET` | `/:slug` | Public | Event detail by slug |

Public event endpoints set short cache headers. Event visibility and status transitions are enforced by the event services.

### Organizer events — `/organizer/events`

All routes require an authenticated `ORGANIZER`.

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/` | Create event |
| `GET` | `/` | List organizer's events |
| `GET` | `/:id` | Get own event |
| `PATCH` | `/:id` | Update own event |
| `POST` | `/:id/submit` | Submit event for review |
| `DELETE` | `/:id` | Delete own event if allowed |
| `POST` | `/:id/cancel` | Cancel event |
| `POST` | `/:id/duplicate` | Duplicate event |
| `GET` | `/:id/bookings` | List event bookings |
| `GET` | `/:id/attendees` | List event attendees |

### Organizer profile — `/organizer`

All routes require an authenticated `ORGANIZER`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/profile` | Get own profile |
| `GET` | `/profile/status` | Get verification/KYC status |
| `POST` | `/profile/submit` | Submit organizer information |
| `GET` | `/subscription/plans` | List subscription plans |
| `GET` | `/subscription` | Get subscription overview |
| `GET` | `/payment-methods` | List own payment methods |
| `POST` | `/payment-methods` | Add a payment method |
| `DELETE` | `/payment-methods/:id` | Delete a payment method |

### Bookings — `/bookings`

All routes require an authenticated user. Routes marked **Organizer/Admin** additionally require the corresponding role.

| Method | Route | Access | Purpose |
|---|---|---|---|
| `POST` | `/` | Authenticated | Create booking |
| `GET` | `/my` | Authenticated | List own bookings |
| `GET` | `/promo-balance` | Authenticated | Get promotional balance |
| `GET` | `/event/:eventId` | Organizer/Admin | List bookings for an event |
| `POST` | `/tickets/check-in` | Organizer/Admin | Check in ticket |
| `GET` | `/:id/events` | Authenticated | Get booking payment events |
| `GET` | `/:id/payment-info` | Authenticated | Get booking payment information |
| `POST` | `/:id/change-event/preview` | Authenticated | Preview booking change |
| `POST` | `/:id/change-event` | Authenticated | Change booking event |
| `POST` | `/:id/stk-push` | Authenticated | Start M-Pesa STK ticket payment |
| `GET` | `/:id/stk-status?checkoutRequestId=...` | Authenticated | Check ticket STK status |
| `GET` | `/:id` | Authenticated | Get booking |
| `PATCH` | `/:id/cancel` | Authenticated | Cancel booking when allowed |

Ownership checks apply to attendee and organizer data; possession of a route ID alone does not grant access.

### Payments — `/payments`

| Method | Route | Access | Purpose |
|---|---|---|---|
| `POST` | `/subscriptions/stk-push` | Authenticated | Start subscription payment |
| `POST` | `/subscriptions/admin/grant` | Admin | Grant subscription manually |
| `POST` | `/mpesa/callback/:callbackSecret` | M-Pesa callback | Handle STK callback |
| `POST` | `/mpesa/callback?token=...` | Legacy STK callback compatibility | Handle callback using query token; migrate to path form |
| `POST` | `/c2b/validation/:callbackSecret` | M-Pesa callback | C2B validation |
| `POST` | `/c2b/confirmation/:callbackSecret` | M-Pesa callback | C2B confirmation and ledger processing |

The callback secret must be configured and must match for callback processing. The legacy STK query-token route remains in code for compatibility; query tokens can be exposed in URL logs, so new callback configuration must use the path route and infrastructure must redact that path segment.

### Payment reconciliation — `/payments/reconciliation`

Requires a JWT and a staff/admin role check in the controller.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/ledger` | Search/filter C2B ledger transactions |
| `GET` | `/claims` | List payment claims |
| `POST` | `/ledger/:id/allocate` | Allocate ledger transaction to booking |
| `POST` | `/ledger/:id/dispute` | Flag ledger transaction for dispute |
| `POST` | `/claims/:id/reprocess` | Reprocess a payment claim |

### Payouts

Organizer routes require authentication and resolve the organizer profile from the current user. Admin routes require the `ADMIN` role.

| Method | Route | Access | Purpose |
|---|---|---|---|
| `GET` | `/payouts/me` | Organizer | List own payouts |
| `GET` | `/payouts/me/summary` | Organizer | Pending settlement summary |
| `GET` | `/payouts/:id` | Organizer owner | Get own payout detail |
| `PATCH` | `/payouts/me/payment-method` | Organizer | Select payout destination |
| `GET` | `/admin/payouts` | Admin | List/filter payouts |
| `POST` | `/admin/payouts/run` | Admin | Start monthly payout run |
| `POST` | `/admin/payouts/:id/retry` | Admin | Retry failed payout |
| `POST` | `/admin/payouts/:id/mark-manual-paid` | Admin | Record manual payout |
| `POST` | `/admin/payouts/:id/confirm-paid` | Admin | Confirm payout as paid |
| `POST` | `/admin/payouts/:id/confirm-not-paid` | Admin | Confirm payout was not paid |
| `GET` | `/admin/settings` | Admin | List payout settings |
| `POST` | `/admin/settings` | Admin | Update payout setting |
| `POST` | `/payments/b2c/callback/:callbackSecret` | M-Pesa callback | Process B2C result |
| `POST` | `/payments/b2c/timeout/:callbackSecret` | M-Pesa callback | Process B2C timeout |

Detailed payout rules and callback setup are documented in [apps/api/src/payouts/README.md](apps/api/src/payouts/README.md).

### Administration, notifications, and uploads

| Base route | Access | Operations |
|---|---|---|
| `/admin/analytics` | Admin | `GET /` platform analytics overview |
| `/admin/events` | Admin | `GET /`, `GET /:id`, `POST /:id/review` |
| `/admin/organizers` | Admin | `GET /`, `GET /:id`, `PATCH /:id/suspend`, `PATCH /:id/kyc`, `PATCH /payment-methods/:id/approve`, `PATCH /payment-methods/:id/reject` |
| `/admin/users` | Admin | `GET /`, `GET /organizers/kyc`, `GET /online`, `GET /:id`, `PATCH /:id/status`, `PATCH /:id/verify-email`, `DELETE /:id` (soft delete), `DELETE /:id/sessions`, `PATCH /organizers/:id/kyc` |
| `/notifications` | Authenticated | List own notifications, mark one read, mark all read |
| `/uploads` | Authenticated | `POST /` multipart upload of supported images/PDFs |

Uploads accept JPEG, PNG, WebP, GIF, and PDF by extension and declared MIME type. The current controller enforces a 10 MB upload ceiling and lower 5 MB image limit; uploaded files are served under `/uploads/`.

## Core workflows and business rules

### Event publishing

1. Organizer completes required profile/KYC steps.
2. Organizer creates or edits an event and submits it for review.
3. An administrator reviews and approves, rejects, or requests changes.
4. Public discovery returns events in live status.

The API is the authority for ownership, eligibility, and event state transitions; frontend route guards are not a security boundary.

### Ticket booking and payment

1. Attendee creates a booking for an event/ticket tier.
2. Ticket purchase uses M-Pesa STK Push through the configured Daraja merchant.
3. The callback is validated and matched to a pending payment, then ticket/payment/booking records are updated.
4. Attendee checks status and opens issued tickets after confirmation.
5. C2B ledger ingestion and reconciliation are retained for fallback or matching flows.

Payment and booking operations maintain ledger/payment events for tracking. Callbacks should be treated as untrusted network input and are authenticated with `MPESA_CALLBACK_SECRET`.

### Subscriptions

Organizers can view available plans and initiate a subscription STK payment. An administrator can grant a subscription through the admin endpoint. Active subscription periods determine eligibility for the reduced ticket commission rate.

### Monthly payouts

- The scheduled payout job runs at **02:00 Africa/Nairobi on the first day of each month**.
- It selects confirmed, unsettled bookings in the previous EAT calendar month where the event has ended by the period boundary.
- Gross is the selected bookings' ticket total. Commission is calculated in basis points; net payout equals gross less commission.
- Default commission: **6%** for standard organizers and **3%** for an organizer with an active subscription.
- Default automated payout range: **KES 10–250,000**. Above-range payouts are marked for manual processing. Below-minimum amounts are skipped.
- Automatic disbursement requires an eligible M-Pesa phone payout destination.
- Payout callbacks and admin reconciliation update payout state. Suspended organizers' otherwise-eligible bookings are not automatically discarded.

Admins can trigger a run manually, but payout processing should be done only after validating merchant configuration and reconciliation procedures.

### Analytics definitions

Admin analytics are platform-wide aggregates:

- **Gross ticket volume:** sum of confirmed/checked-in booking totals; it is not net platform revenue.
- **Tickets sold:** sum of booking ticket quantity for confirmed/checked-in bookings.
- **Live events:** count of events whose status is `LIVE`.
- **Active organizers:** organizer profiles whose user account is active.
- **Booking conversion:** confirmed/checked-in booking count divided by all booking records. This is a simple booking ratio, not a visitor/session funnel.
- **Top events:** up to five events ranked by gross booking totals.

## Technology and repository structure

### Technology

- Node.js 20+
- pnpm workspace (package manager declared in root `package.json`)
- Next.js 16, React 19, TypeScript, Tailwind CSS
- NestJS 11 and TypeScript
- PostgreSQL and Prisma 6
- Safaricom M-Pesa Daraja for STK Push and B2C
- Resend for email
- Leaflet for maps
- Docker Compose provisions PostgreSQL/PostGIS and Redis for local development. Redis is currently provisioned as infrastructure but is not a required data store in the main API flow.

### Repository structure

```text
apps/
  api/
    prisma/
      schema.prisma       Database schema
      migrations/         Versioned SQL migrations
      seed.ts             Development/bootstrap seed script
    src/                  NestJS application modules
    test/                 API end-to-end test setup
  web/
    src/app/              Next.js App Router pages
    src/components/       Shared UI components
    src/lib/              API clients, auth, and utilities
packages/
  shared/                 Shared TypeScript types/exports
infra/
  docker-compose.yml      Local PostgreSQL/PostGIS and Redis
```

## Requirements

- Node.js 20 or newer (the minimum declared in the root package manifest).
- pnpm version declared in `package.json`/`packageManager`.
- Docker Desktop or Docker Engine with Compose.
- M-Pesa Daraja sandbox account and callback reachability for end-to-end payment tests.
- Resend API key if email delivery is required.

Enable Corepack and activate the workspace package manager if needed:

```sh
corepack enable
corepack prepare pnpm@12.3.4 --activate
```

## Local setup

Commands below run from the repository root.

1. Install workspace dependencies:

   ```sh
   pnpm install
   ```

2. Create app environment files. PowerShell:

   ```powershell
   Copy-Item .env.example apps\api\.env
   Copy-Item .env.example apps\web\.env.local
   ```

   macOS/Linux:

   ```sh
   cp .env.example apps/api/.env
   cp .env.example apps/web/.env.local
   ```

3. Edit each file. In particular, point `NEXT_PUBLIC_API_URL` to `http://localhost:3001` and replace all placeholder secrets. Do not copy production secrets into a developer workstation or commit any `.env` file.

4. Start local PostgreSQL/PostGIS and Redis:

   ```sh
   docker compose -f infra/docker-compose.yml up -d
   ```

   Local Compose defaults are for development only.

5. Generate Prisma Client and apply checked-in migrations:

   ```sh
   pnpm --filter api exec prisma generate
   pnpm --filter api exec prisma migrate deploy
   ```

6. Build once, then start both apps:

   ```sh
   pnpm build
   pnpm dev
   ```

By default, the web app runs at `http://localhost:3000` and the API at `http://localhost:3001`. Use `pnpm dev:web` and `pnpm dev:api` to run a single app. The API production entry is `apps/api/dist/main.js`, produced by `pnpm --filter api build`.

The API seed script is `apps/api/prisma/seed.ts`. Inspect and adapt it before use: its bootstrap administrator details are currently hard-coded in source and must not be used as-is in a shared or production environment.

## Configuration

The root `.env.example` contains local templates. The API loads environment values through Nest Config; the web app exposes only `NEXT_PUBLIC_*` settings to browser bundles. `API_URL` is used by the optional C2B registration utility, not as the browser's API origin.

| Variable | Consumer | Purpose |
|---|---|---|
| `NODE_ENV` | API | Runtime environment |
| `PORT` | API | Listening port; default `3001` |
| `DATABASE_URL` | API/Prisma | PostgreSQL connection |
| `CORS_ORIGINS` | API | Comma-separated browser origins |
| `JWT_SECRET` | API | JWT signing and verification secret for access and refresh tokens in the current implementation |
| `JWT_REFRESH_SECRET`, `JWT_EXPIRES_IN`, `TICKET_SECRET` | Template only | Present in the example environment file but not consumed by current app code; do not assume these settings alter runtime behavior |
| `API_URL` | API utility script | Public API origin used by the C2B URL registration script |
| `NEXT_PUBLIC_API_URL` | Web | API base URL |
| `NEXT_PUBLIC_APP_NAME` | Web | Public app name |
| `RESEND_API_KEY` | API | Resend email API key |
| `EMAIL_FROM` | API | Email sender |
| `MPESA_ENVIRONMENT` | API | `sandbox` or `production` |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` | API | Daraja OAuth credentials |
| `MPESA_SHORTCODE`, `MPESA_PASSKEY` | API | STK merchant settings |
| `MPESA_CALLBACK_SECRET` | API/Safaricom | Shared callback authentication secret |
| `MPESA_CALLBACK_URL` | API/Safaricom | STK result callback |
| `MPESA_B2C_INITIATOR_NAME`, `MPESA_B2C_SECURITY_CREDENTIAL` | API | B2C payout credentials |
| `MPESA_B2C_RESULT_URL`, `MPESA_B2C_TIMEOUT_URL` | API/Safaricom | B2C callback destinations |
| `PAYOUTS_ENABLED` | API | Enables/disables payout processing |
| `ALLOW_LEGACY_SMS_VERIFY` | API | Controls legacy SMS payment verification; default should remain false |

Generate strong random values for JWT and callback secrets. Never use example values in a deployment. Callback URLs must be public HTTPS endpoints and include the callback secret as the final path segment:

```text
https://api.example.com/payments/mpesa/callback/<secret>
https://api.example.com/payments/b2c/callback/<secret>
https://api.example.com/payments/b2c/timeout/<secret>
https://api.example.com/payments/c2b/validation/<secret>
https://api.example.com/payments/c2b/confirmation/<secret>
```

The STK callback also retains a legacy query-token form for compatibility. Avoid it for new configuration because URL query strings are commonly captured in proxy/access logs. Configure log redaction for callback secret path segments as well. Safaricom C2B validation and confirmation URLs must be registered with the merchant account.

## Database operations

The database schema is [apps/api/prisma/schema.prisma](apps/api/prisma/schema.prisma). Use versioned migrations in `apps/api/prisma/migrations`.

```sh
# Generate client from the current schema
pnpm --filter api exec prisma generate

# Apply checked-in migrations (CI/deploy-safe)
pnpm --filter api exec prisma migrate deploy

# Create a migration during local schema development
pnpm --filter api exec prisma migrate dev --name describe_the_change

# Inspect migration status
pnpm --filter api exec prisma migrate status
```

Do not edit migrations that have already been applied to a shared database. Create a new migration for follow-up changes. Back up databases before production migrations and validate rollback/recovery procedures.

## Development commands and tests

| Command | Description |
|---|---|
| `pnpm dev` | Run API and web in parallel |
| `pnpm dev:api` | Run NestJS in watch mode |
| `pnpm dev:web` | Run Next.js dev server |
| `pnpm build` | Build shared package, API, and web app |
| `pnpm test` | Run package test scripts recursively |
| `pnpm lint` | Run package lint scripts recursively; review before use because API lint script includes `--fix` |
| `pnpm --filter api exec jest --runInBand` | Run API unit tests |
| `pnpm --filter api test:cov` | Run API unit tests with coverage |
| `pnpm --filter api exec jest --config ./test/jest-e2e.json` | Run API end-to-end tests |
| `pnpm --filter web lint` | Lint the web app |

The API Jest configuration lives in `apps/api/package.json`; test files use `*.spec.ts`. End-to-end tests may require a running database and environment configuration.

## Deployment and security checklist

- Use strong, unique secrets and secret-manager/environment injection. Do not commit `.env` files.
- Set exact production `CORS_ORIGINS`; do not rely on local defaults.
- Require TLS for public web, API, and M-Pesa callback endpoints.
- Configure and verify the M-Pesa callback secret before processing payments; callbacks reject invalid/missing secret credentials.
- Redact callback path tokens, OTPs, access tokens, personal data, and payment payloads from infrastructure logs.
- Use production Daraja credentials only in the production environment. Test full STK, callback, C2B fallback/reconciliation, and B2C payout paths in sandbox first.
- Replace local PostgreSQL credentials, use least-privilege database access, restrict network exposure, and configure automated backups.
- Review the hard-coded admin bootstrap in `apps/api/prisma/seed.ts`; remove/replace credentials and provision administrators through a secure one-time process.
- Monitor payment/payout state transitions and reconcile M-Pesa records; never infer a successful payment only from a browser response.
- Run API unit tests and `pnpm build` before deployment.
- Ensure deployment runs the API from `apps/api/dist/main.js` after a successful API build.

## Known limitations

The following are represented in code but are not complete production features:

- The API handlers for `/auth/forgot-password`, `/auth/reset-password`, and `/auth/change-password` currently return success-shaped responses without implementing the corresponding secure credential workflow. Do not present these as functional password recovery/change until implemented and tested.
- Organizer analytics, organizer settings, and organizer payments pages currently show placeholder/empty-state content rather than complete live dashboards.
- Admin support, disputes, and audit-log pages exist in the web app, but this repository does not currently define corresponding dedicated API controllers for those pages.
- The default development seed script contains hard-coded administrator bootstrap data and is unsafe to reuse as-is outside isolated development.
- Redis is part of the local Compose stack, but the main API does not currently rely on it for application data or caching.
- M-Pesa callback URL path secrets are bearer credentials. They must be protected from logs and rotated if exposed; the legacy STK query-token route should be removed after existing callback registrations are migrated.

## License

Proprietary. All rights reserved.
