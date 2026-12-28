/*
  Warnings:

  - You are about to drop the column `phone_number` on the `payment_methods` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[claimed_receipt_code]` on the table `bookings` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "MpesaLedgerStatus" AS ENUM ('RECEIVED', 'ALLOCATED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "PaymentClaimStatus" AS ENUM ('VERIFIED', 'PENDING_REVIEW', 'REJECTED');

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'PENDING_VERIFICATION';

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'PENDING_REVIEW';

-- DropIndex
DROP INDEX "bookings_attendee_id_event_id_idx";

-- DropIndex
DROP INDEX "bookings_attendee_id_idx";

-- DropIndex
DROP INDEX "bookings_booking_reference_idx";

-- DropIndex
DROP INDEX "bookings_expires_at_idx";

-- DropIndex
DROP INDEX "bookings_status_idx";

-- DropIndex
DROP INDEX "e_tickets_ticket_code_idx";

-- DropIndex
DROP INDEX "events_status_idx";

-- DropIndex
DROP INDEX "login_sessions_user_id_idx";

-- DropIndex
DROP INDEX "notifications_user_id_idx";

-- DropIndex
DROP INDEX "notifications_user_id_read_at_idx";

-- DropIndex
DROP INDEX "organizer_profiles_user_id_idx";

-- DropIndex
DROP INDEX "payment_methods_organizer_id_idx";

-- DropIndex
DROP INDEX "payment_methods_organizer_id_is_active_idx";

-- DropIndex
DROP INDEX "payments_mpesa_receipt_idx";

-- DropIndex
DROP INDEX "subscriptions_organizer_id_idx";

-- DropIndex
DROP INDEX "ticket_tiers_event_id_idx";

-- DropIndex
DROP INDEX "ticket_tiers_event_id_is_active_idx";

-- DropIndex
DROP INDEX "users_email_idx";

-- DropIndex
DROP INDEX "users_phone_idx";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "claimed_receipt_code" VARCHAR(50),
ADD COLUMN     "verification_note" TEXT;

-- AlterTable
ALTER TABLE "payment_methods" DROP COLUMN "phone_number",
ADD COLUMN     "phoneNumber" VARCHAR(20);

-- CreateTable
CREATE TABLE "mpesa_ledger_transactions" (
    "id" UUID NOT NULL,
    "receipt_code" VARCHAR(50) NOT NULL,
    "amount_kes" INTEGER NOT NULL,
    "shortcode" VARCHAR(20) NOT NULL,
    "account_ref" VARCHAR(100),
    "payer_phone_masked" VARCHAR(30),
    "transaction_at" TIMESTAMPTZ NOT NULL,
    "raw_payload" JSONB NOT NULL DEFAULT '{}',
    "status" "MpesaLedgerStatus" NOT NULL DEFAULT 'RECEIVED',
    "claimed_booking_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "mpesa_ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_claims" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "ledger_tx_id" UUID,
    "receipt_code" VARCHAR(50) NOT NULL,
    "sms_sha256" VARCHAR(64) NOT NULL,
    "status" "PaymentClaimStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "mismatch_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payment_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mpesa_ledger_transactions_receipt_code_key" ON "mpesa_ledger_transactions"("receipt_code");

-- CreateIndex
CREATE UNIQUE INDEX "mpesa_ledger_transactions_claimed_booking_id_key" ON "mpesa_ledger_transactions"("claimed_booking_id");

-- CreateIndex
CREATE INDEX "mpesa_ledger_transactions_shortcode_account_ref_idx" ON "mpesa_ledger_transactions"("shortcode", "account_ref");

-- CreateIndex
CREATE INDEX "mpesa_ledger_transactions_status_transaction_at_idx" ON "mpesa_ledger_transactions"("status", "transaction_at");

-- CreateIndex
CREATE INDEX "payment_claims_receipt_code_idx" ON "payment_claims"("receipt_code");

-- CreateIndex
CREATE INDEX "payment_claims_booking_id_receipt_code_sms_sha256_idx" ON "payment_claims"("booking_id", "receipt_code", "sms_sha256");

-- CreateIndex
CREATE INDEX "payment_claims_booking_id_idx" ON "payment_claims"("booking_id");

-- CreateIndex
CREATE INDEX "payment_claims_user_id_idx" ON "payment_claims"("user_id");

-- CreateIndex
CREATE INDEX "payment_claims_status_created_at_idx" ON "payment_claims"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_claimed_receipt_code_key" ON "bookings"("claimed_receipt_code");

-- CreateIndex
CREATE INDEX "events_status_county_starts_at_idx" ON "events"("status", "county", "starts_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "mpesa_ledger_transactions" ADD CONSTRAINT "mpesa_ledger_transactions_claimed_booking_id_fkey" FOREIGN KEY ("claimed_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claims" ADD CONSTRAINT "payment_claims_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claims" ADD CONSTRAINT "payment_claims_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claims" ADD CONSTRAINT "payment_claims_ledger_tx_id_fkey" FOREIGN KEY ("ledger_tx_id") REFERENCES "mpesa_ledger_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
