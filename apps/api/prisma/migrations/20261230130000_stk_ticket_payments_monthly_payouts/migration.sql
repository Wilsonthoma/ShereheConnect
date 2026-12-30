ALTER TYPE "PayoutStatus" ADD VALUE IF NOT EXISTS 'MANUAL_REQUIRED';

ALTER TABLE "organizer_profiles"
ADD COLUMN "payout_method_id" UUID;

ALTER TABLE "organizer_profiles"
ADD CONSTRAINT "organizer_profiles_payout_method_id_fkey"
FOREIGN KEY ("payout_method_id") REFERENCES "payment_methods"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "organizer_profiles_payout_method_id_idx"
ON "organizer_profiles"("payout_method_id");

ALTER TABLE "organizer_payouts"
ALTER COLUMN "mpesa_phone" DROP NOT NULL;

INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES
  ('ticket_commission_bps_standard', '600', CURRENT_TIMESTAMP),
  ('ticket_commission_bps_subscribed', '300', CURRENT_TIMESTAMP),
  ('payout_minimum_kes', '10', CURRENT_TIMESTAMP),
  ('payout_maximum_kes', '250000', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE
SET "value" = EXCLUDED."value", "updated_at" = CURRENT_TIMESTAMP;
