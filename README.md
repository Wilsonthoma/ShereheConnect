# ShereheConnect

ShereheConnect is an event discovery, ticketing, and organizer platform for Kenya. Attendees discover events and book tickets; organizers publish events and manage sales; administrators review platform activity, payments, and payouts.

## Contents

- [Product overview](#product-overview)
- [Technology](#technology)
- [Repository layout](#repository-layout)
- [Requirements](#requirements)
- [Local development](#local-development)
- [Environment configuration](#environment-configuration)
- [Database and migrations](#database-and-migrations)
- [Payments and organizer payouts](#payments-and-organizer-payouts)
- [Testing and builds](#testing-and-builds)
- [Production checklist](#production-checklist)
- [License](#license)

## Product overview

### Attendees

- Browse events and view event details.
- Create bookings and pay with an M-Pesa STK Push.
- Check payment status and access issued e-tickets.

### Organizers

- Complete organizer onboarding and submit profile/KYC information.
- Create and manage events, ticket tiers, and payment methods.
- Review ticket sales and event analytics.
- Select an eligible payout method and view settlement and payout history.
- Manage an organizer subscription.

### Administrators

- Review events and organizer KYC submissions.
- Manage users and organizers, including account suspensions.
- Review payment and payout activity and process payouts requiring manual handling.
- View platform analytics, including ticket revenue, tickets sold, live events, active organizers, booking conversion, and top-performing events.

Suspending an organizer restricts account access; it does not by itself cancel eligible confirmed ticket-sale earnings. Eligible, unsettled bookings remain subject to normal checks and the scheduled monthly payout cycle.

## Technology

- **Workspace/package manager:** pnpm workspaces
- **Web:** Next.js 16, React 19, TypeScript, Tailwind CSS
- **API:** NestJS 11, TypeScript
- **Database/ORM:** PostgreSQL with Prisma
- **Local infrastructure:** Docker Compose provides PostgreSQL/PostGIS and Redis
- **Payments:** Safaricom M-Pesa Daraja (STK Push, C2B fallback/reconciliation, and B2C payouts)
- **Email:** Resend
- **Maps:** Leaflet

## Repository layout

```text
apps/
  api/                 NestJS API, Prisma schema, migrations, and seed script
  web/                 Next.js attendee, organizer, and admin application
packages/
  shared/              Shared TypeScript types and utilities
infra/
  docker-compose.yml   Local PostgreSQL/PostGIS and Redis services
```

## Requirements

- Node.js 20 or newer
- pnpm 12.3.4 (the version declared by the workspace)
- Docker Desktop or Docker Engine with Docker Compose
- Safaricom Daraja sandbox credentials for M-Pesa integration testing
- A Resend API key if email delivery is needed locally

Enable Corepack if pnpm is not installed:

```sh
corepack enable
corepack prepare pnpm@12.3.4 --activate
```

## Local development

Run these commands from the repository root.

1. Install dependencies:

   ```sh
   pnpm install
   ```

2. Create app-specific environment files from the root template. In PowerShell:

   ```powershell
   Copy-Item .env.example apps\api\.env
   Copy-Item .env.example apps\web\.env.local
   ```

   On macOS/Linux, use `cp .env.example apps/api/.env` and `cp .env.example apps/web/.env.local`.

3. Update the local secrets and URLs in those files as described in [Environment configuration](#environment-configuration).

4. Start the local database and Redis:

   ```sh
   docker compose -f infra/docker-compose.yml up -d
   ```

5. Generate Prisma Client and apply checked-in migrations:

   ```sh
   pnpm --filter api exec prisma generate
   pnpm --filter api exec prisma migrate deploy
   ```

6. Build the workspace packages once, then start the web app and API:

   ```sh
   pnpm build
   pnpm dev
   ```

The web application is served at `http://localhost:3000`; the API listens on `http://localhost:3001` by default. To run either app separately, use `pnpm dev:web` or `pnpm dev:api`.

The seed script at `apps/api/prisma/seed.ts` provisions bootstrap data. Review and secure its administrator setup before running it; do not use the checked-in seed configuration in a shared or production environment.

## Environment configuration

The root `.env.example` is a template for both app environment files. Replace development placeholders before use. At minimum:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Authentication token signing secrets |
| `TICKET_SECRET` | Ticket-related signing secret |
| `PORT` | API listening port; defaults to `3001` |
| `NEXT_PUBLIC_API_URL` | API base URL used by the browser |
| `CORS_ORIGINS` | Comma-separated allowed browser origins |
| `RESEND_API_KEY`, `EMAIL_FROM` | Email delivery configuration |
| `MPESA_ENVIRONMENT` | `sandbox` or `production` Daraja environment |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` | Daraja API credentials |
| `MPESA_SHORTCODE`, `MPESA_PASSKEY` | STK Push merchant configuration |
| `MPESA_CALLBACK_SECRET` | Required in production to authenticate M-Pesa callbacks |
| `MPESA_CALLBACK_URL` | Public HTTPS STK callback URL |
| `MPESA_B2C_INITIATOR_NAME`, `MPESA_B2C_SECURITY_CREDENTIAL` | B2C payout credentials |
| `MPESA_B2C_RESULT_URL`, `MPESA_B2C_TIMEOUT_URL` | Public HTTPS B2C callback URLs |

New M-Pesa callback URLs use the same high-entropy, URL-safe `MPESA_CALLBACK_SECRET` as their final path segment. STK callbacks also temporarily accept the existing `?token=` URL form so already-issued prompts can complete; configure new requests with the path form below:

```text
https://api.example.com/payments/mpesa/callback/<secret>
https://api.example.com/payments/b2c/callback/<secret>
https://api.example.com/payments/b2c/timeout/<secret>
https://api.example.com/payments/c2b/confirmation/<secret>
```

Register the C2B validation and confirmation URLs with Safaricom. Restrict access to infrastructure logs and redact callback path tokens. See [the payout operations notes](apps/api/src/payouts/README.md) for the full callback route list.

For local development, set `NEXT_PUBLIC_API_URL=http://localhost:3001`. Leave Daraja integration disabled/unconfigured unless valid sandbox credentials and a publicly reachable HTTPS callback URL are available. If `RESEND_API_KEY` is not configured, email delivery will not work.

## Database and migrations

The Prisma schema is `apps/api/prisma/schema.prisma`; migration history is under `apps/api/prisma/migrations/`.

- Apply existing migrations: `pnpm --filter api exec prisma migrate deploy`
- Create a migration during development: `pnpm --filter api exec prisma migrate dev --name <description>`
- Regenerate Prisma Client after schema changes: `pnpm --filter api exec prisma generate`

Do not edit an already-applied migration. Create a new migration for subsequent schema changes. The Compose database uses local development credentials; replace them and restrict database access in any shared or production environment.

## Payments and organizer payouts

- Ticket payments use M-Pesa STK Push. C2B ledger processing remains available for supported fallback and reconciliation workflows.
- STK callbacks are authenticated and routed to the appropriate payment flow. The C2B and B2C callback endpoints also require the configured callback secret.
- Attendee payments are collected into the platform's central M-Pesa account via STK Push. Organizers do not need a subscription to host events; subscriptions are optional.
- Organizer payouts run monthly at 02:00 in the `Africa/Nairobi` time zone for confirmed, unsettled bookings from events that have ended. Payouts go to each organizer's configured M-Pesa destination.
- The default commission is 6% without an active subscription and 3% while an organizer subscription is active. Platform payout settings may change these rates.
- The configured default automatic payout range is KES 10–250,000. Payouts exceeding the automated limit require administrative handling.
- An organizer must have an eligible payout destination for automatic M-Pesa disbursement.

Before enabling live payments, configure Daraja production credentials and all callback URLs, verify the registered Safaricom endpoints, and test the complete payment and payout lifecycle in the sandbox.

## Testing and builds

From the repository root:

```sh
# Build shared types, API, and web application
pnpm build

# Run API unit tests
pnpm --filter api exec jest --runInBand

# Run API end-to-end tests, if their configuration is available
pnpm --filter api exec jest --config ./test/jest-e2e.json

# Lint the web application
pnpm --filter web lint
```

The API also provides `pnpm --filter api test:cov` for coverage. Ensure the database and required environment variables are available for tests that exercise database-backed behavior.

## Production checklist

- Use strong, unique secrets and production service credentials; never commit `.env` files.
- Set `NODE_ENV=production` and configure `MPESA_CALLBACK_SECRET`; the API refuses to start in production without it.
- Update Daraja and Safaricom registrations to use HTTPS callback URLs containing the callback secret as the final path segment.
- Redact callback path tokens and personal/payment data from reverse-proxy and application logs.
- Set `CORS_ORIGINS` to the exact production web origins.
- Use managed PostgreSQL backups, least-privilege database credentials, and restricted network access.
- Review the bootstrap seed script before use; do not use its checked-in administrator setup in production.
- Run `pnpm build` and the API test suite before deploying.

## License

Proprietary. All rights reserved.
