# Organizer Payouts

Confirmed ticket revenue is settled after the configured delay and only after the event ends. Gross revenue is the confirmed booking total. Fee is `floor(gross * commissionBps / 10000)` and net is `gross - fee`.

- Commission: change `ticket_commission_bps` in platform settings or set `TICKET_COMMISSION_BPS`.
- Settlement delay: change `payout_settlement_delay_days` or `PAYOUT_SETTLEMENT_DELAY_DAYS`.
- Manual all-organizer run: `POST /admin/payouts/run`.
- Retry one failed payout: `POST /admin/payouts/:id/retry`.
- Safaricom B2C callbacks update the payout to `COMPLETED` or `FAILED`. Inspect status from `/admin/payouts`, `/payouts/me`, or `OrganizerPayout.status`.

Set a high-entropy, URL-safe `MPESA_CALLBACK_SECRET` in production. M-Pesa callback URLs must be public HTTPS endpoints with that value as the final path segment; query-string credentials are not accepted:

- STK result: `MPESA_CALLBACK_URL=https://api.example.com/payments/mpesa/callback/<secret>`
- B2C result: `MPESA_B2C_RESULT_URL=https://api.example.com/payments/b2c/callback/<secret>`
- B2C timeout: `MPESA_B2C_TIMEOUT_URL=https://api.example.com/payments/b2c/timeout/<secret>`
- C2B validation and confirmation: `/payments/c2b/validation/<secret>` and `/payments/c2b/confirmation/<secret>`

Register the C2B URLs with Safaricom. Restrict access to reverse-proxy/access logs and redact the callback path token there.
