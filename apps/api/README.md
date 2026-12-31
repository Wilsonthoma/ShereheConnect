# ShereheConnect API

The API is a NestJS application for ShereheConnect. The root [README](../../README.md) is the canonical guide to system architecture, roles, routes, payment/payout rules, environment configuration, security, and known limitations.

## Local development

Run commands from the repository root unless noted otherwise.

```sh
pnpm install
docker compose -f infra/docker-compose.yml up -d
pnpm --filter api exec prisma generate
pnpm --filter api exec prisma migrate deploy
pnpm dev:api
```

The API listens on port `3001` by default. Configure environment variables in `apps/api/.env`; see the root `.env.example` and [root setup guide](../../README.md#local-setup).

## Build and run

```sh
pnpm --filter api build
pnpm --filter api start:prod
```

The Nest build emits `dist/main.js` relative to this app directory. Build before running the production start script.

## Database

- Prisma schema: `prisma/schema.prisma`
- Migrations: `prisma/migrations/`
- Apply migrations: `pnpm --filter api exec prisma migrate deploy`
- Create a development migration: `pnpm --filter api exec prisma migrate dev --name describe_the_change`
- Regenerate Prisma Client: `pnpm --filter api exec prisma generate`

Do not modify migrations already applied to shared environments. Review `prisma/seed.ts` before use; it contains hard-coded bootstrap administrator data and is not safe for production use as-is.

## Tests and lint

```sh
pnpm --filter api exec jest --runInBand
pnpm --filter api test:cov
pnpm --filter api exec jest --config ./test/jest-e2e.json
```

The API package's `lint` script runs ESLint with `--fix`; review the resulting worktree before keeping lint-generated changes.

## Payment callback configuration

M-Pesa callback routes and payout operations are documented in [payouts README](src/payouts/README.md). Callback authentication fails closed: configure a high-entropy `MPESA_CALLBACK_SECRET`, use public HTTPS callback URLs, and redact callback path tokens from access logs.
