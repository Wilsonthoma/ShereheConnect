ALTER TYPE "PayoutStatus" ADD VALUE IF NOT EXISTS 'PENDING_REVIEW';

CREATE INDEX IF NOT EXISTS "organizer_payouts_b2c_originator_id_idx"
ON "organizer_payouts"("b2c_originator_id");

INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES ('payouts_enabled', 'true', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
