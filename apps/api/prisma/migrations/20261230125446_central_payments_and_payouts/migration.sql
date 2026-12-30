-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('UNSETTLED', 'SETTLED', 'REFUNDED', 'IN_DISPUTE');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'REVERSED');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "payout_id" UUID,
ADD COLUMN     "settlement_status" "SettlementStatus" NOT NULL DEFAULT 'UNSETTLED';

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "payment_mode" VARCHAR(30) NOT NULL DEFAULT 'CENTRAL';

-- AlterTable
ALTER TABLE "organizer_profiles" ADD COLUMN     "payout_method" VARCHAR(30),
ADD COLUMN     "payout_phone" VARCHAR(20);

-- CreateTable
CREATE TABLE "organizer_payouts" (
    "id" UUID NOT NULL,
    "organizer_id" UUID NOT NULL,
    "period_start" TIMESTAMPTZ NOT NULL,
    "period_end" TIMESTAMPTZ NOT NULL,
    "gross_kes" INTEGER NOT NULL,
    "fee_kes" INTEGER NOT NULL,
    "net_kes" INTEGER NOT NULL,
    "fee_rate_bps" INTEGER NOT NULL,
    "mpesa_phone" VARCHAR(20) NOT NULL,
    "b2c_conversation_id" VARCHAR(100),
    "b2c_originator_id" VARCHAR(100),
    "b2c_receipt" VARCHAR(50),
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "failure_reason" TEXT,
    "processed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "organizer_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_ledger_entries" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "amount_kes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "organizer_payouts_organizer_id_status_created_at_idx" ON "organizer_payouts"("organizer_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "organizer_payouts_status_created_at_idx" ON "organizer_payouts"("status", "created_at");

-- CreateIndex
CREATE INDEX "organizer_payouts_b2c_conversation_id_idx" ON "organizer_payouts"("b2c_conversation_id");

-- CreateIndex
CREATE INDEX "payout_ledger_entries_booking_id_idx" ON "payout_ledger_entries"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_ledger_entries_payout_id_booking_id_key" ON "payout_ledger_entries"("payout_id", "booking_id");

-- CreateIndex
CREATE INDEX "payments_booking_id_status_idx" ON "payments"("booking_id", "status");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "organizer_payouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizer_payouts" ADD CONSTRAINT "organizer_payouts_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_ledger_entries" ADD CONSTRAINT "payout_ledger_entries_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "organizer_payouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_ledger_entries" ADD CONSTRAINT "payout_ledger_entries_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES
  ('ticket_commission_bps', '500', CURRENT_TIMESTAMP),
  ('payout_settlement_delay_days', '7', CURRENT_TIMESTAMP),
  ('payout_auto_run_hour_eat', '2', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

UPDATE "events" SET "payment_mode" = 'LEGACY_ORGANIZER_TILL' WHERE "created_at" < CURRENT_TIMESTAMP;

UPDATE "organizer_profiles" op
SET "payout_phone" = u.phone
FROM "users" u
WHERE op."user_id" = u.id AND op."payout_phone" IS NULL;
