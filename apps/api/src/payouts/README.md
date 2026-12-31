# Organizer Payouts

Attendee ticket payments are collected into the platform's central M-Pesa account using STK Push. Organizers do not need a subscription to create and host events. Confirmed ticket revenue is settled monthly after events end to each organizer's configured payout phone. Gross revenue is the confirmed booking total. Fee is `floor(gross * commissionBps / 10000)` and net is `gross - fee`.

- Commission defaults: 600 basis points (6%) for organizers without an active subscription and 300 basis points (3%) while an organizer subscription is active. Subscriptions are optional and also grant their listed plan benefits. Admins can update `ticket_commission_bps_standard` and `ticket_commission_bps_subscribed` in platform settings.
- Payout limits: defaults are KES 10 minimum and KES 250,000 maximum for automated payouts. Admins can update `payout_minimum_kes` and `payout_maximum_kes`.
- Payouts can be paused or resumed by admins with the `payouts_enabled` setting.
- Payout schedule: monthly at 02:00 in `Africa/Nairobi` for confirmed, unsettled bookings for events that ended before the previous month's end. Older unsettled event revenue remains eligible for a later run.
- Manual all-organizer run: `POST /admin/payouts/run`.
- Retry one failed payout: `POST /admin/payouts/:id/retry`.
- Safaricom B2C callbacks update the payout to `COMPLETED` or `FAILED`. Inspect status from `/admin/payouts`, `/payouts/me`, or `OrganizerPayout.status`.

Set a high-entropy, URL-safe `MPESA_CALLBACK_SECRET` in production. New M-Pesa callback URLs must be public HTTPS endpoints with that value as the final path segment. STK callbacks temporarily accept the existing `?token=` form for already-issued prompts:

- STK result: `MPESA_CALLBACK_URL=https://api.example.com/payments/mpesa/callback/<secret>`
- B2C result: `MPESA_B2C_RESULT_URL=https://api.example.com/payments/b2c/callback/<secret>`
- B2C timeout: `MPESA_B2C_TIMEOUT_URL=https://api.example.com/payments/b2c/timeout/<secret>`
- C2B validation and confirmation: `/payments/c2b/validation/<secret>` and `/payments/c2b/confirmation/<secret>`

Register the C2B URLs with Safaricom. Restrict access to reverse-proxy/access logs and redact the callback path token there.
