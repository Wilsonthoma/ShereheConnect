ALTER TABLE "events" ALTER COLUMN "payment_mode" TYPE VARCHAR(30);

INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES
  ('ticket_commission_bps', '500', CURRENT_TIMESTAMP),
  ('payout_settlement_delay_days', '7', CURRENT_TIMESTAMP),
  ('payout_auto_run_hour_eat', '2', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

UPDATE "events" SET "payment_mode" = 'LEGACY_ORGANIZER_TILL' WHERE "created_at" < CURRENT_TIMESTAMP;

UPDATE "organizer_profiles" op
SET "payout_phone" = LEFT(u.phone, 20)
FROM "users" u
WHERE op."user_id" = u.id AND op."payout_phone" IS NULL;
