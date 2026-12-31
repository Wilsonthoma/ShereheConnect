# ShereheConnect Web

The web app is the Next.js frontend for ShereheConnect attendee, organizer, and administrator experiences. The root [README](../../README.md) is the canonical guide to all system features, routes, API behavior, environment setup, payments/payouts, and known implementation limitations.

## Local development

From the repository root:

```sh
pnpm install
Copy-Item .env.example apps\web\.env.local
pnpm dev:web
```

On macOS/Linux, replace the `Copy-Item` command with:

```sh
cp .env.example apps/web/.env.local
```

Set `NEXT_PUBLIC_API_URL` to the API origin, normally `http://localhost:3001`. The web app normally runs at `http://localhost:3000`.

## Build and lint

```sh
pnpm --filter web build
pnpm --filter web start
pnpm --filter web lint
```

The app uses the Next.js App Router under `src/app`, shared components under `src/components`, and API/auth helpers under `src/lib`. Current public, attendee, organizer, and admin routes are listed in the [root route guide](../../README.md#web-application-routes). Some organizer/admin pages are placeholders; see [known limitations](../../README.md#known-limitations).
