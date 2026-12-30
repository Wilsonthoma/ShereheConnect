# Organizer Payouts

Confirmed ticket revenue is settled after the configured delay and only after the event ends. Gross revenue is the confirmed booking total. Fee is `floor(gross * commissionBps / 10000)` and net is `gross - fee`.

- Commission: change `ticket_commission_bps` in platform settings or set `TICKET_COMMISSION_BPS`.
- Settlement delay: change `payout_settlement_delay_days` or `PAYOUT_SETTLEMENT_DELAY_DAYS`.
- Manual all-organizer run: `POST /admin/payouts/run`.
- Retry one failed payout: `POST /admin/payouts/:id/retry`.
- Safaricom B2C callbacks update the payout to `COMPLETED` or `FAILED`. Inspect status from `/admin/payouts`, `/payouts/me`, or `OrganizerPayout.status`.

Configure `MPESA_B2C_RESULT_URL` and `MPESA_B2C_TIMEOUT_URL` as public HTTPS callbacks.
