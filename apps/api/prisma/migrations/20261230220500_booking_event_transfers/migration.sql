CREATE TYPE "BookingChangeStatus" AS ENUM ('PENDING_PAYMENT', 'COMPLETED', 'FAILED', 'EXPIRED');
CREATE TYPE "PromoBalanceTransactionType" AS ENUM ('BOOKING_APPLIED', 'TRANSFER_APPLIED', 'TRANSFER_CREDIT', 'TRANSFER_RESTORED');

ALTER TABLE "users"
ADD COLUMN "promo_balance_kes" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "bookings"
ADD COLUMN "amount_due_kes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "promo_applied_kes" INTEGER NOT NULL DEFAULT 0;

UPDATE "bookings"
SET "amount_due_kes" = "total_amount_kes";

CREATE TABLE "booking_changes" (
  "id" UUID NOT NULL,
  "source_booking_id" UUID NOT NULL,
  "target_booking_id" UUID NOT NULL,
  "status" "BookingChangeStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  "source_value_kes" INTEGER NOT NULL,
  "target_value_kes" INTEGER NOT NULL,
  "promo_applied_kes" INTEGER NOT NULL DEFAULT 0,
  "additional_due_kes" INTEGER NOT NULL DEFAULT 0,
  "promo_credit_kes" INTEGER NOT NULL DEFAULT 0,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "completed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "booking_changes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "promo_balance_transactions" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "booking_id" UUID,
  "booking_change_id" UUID,
  "type" "PromoBalanceTransactionType" NOT NULL,
  "amount_kes" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "promo_balance_transactions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "booking_changes_target_booking_id_key"
ON "booking_changes"("target_booking_id");
CREATE UNIQUE INDEX "booking_changes_one_pending_source_key"
ON "booking_changes"("source_booking_id")
WHERE "status" = 'PENDING_PAYMENT';
CREATE INDEX "booking_changes_source_booking_id_status_idx"
ON "booking_changes"("source_booking_id", "status");
CREATE INDEX "booking_changes_status_expires_at_idx"
ON "booking_changes"("status", "expires_at");
CREATE INDEX "promo_balance_transactions_user_id_created_at_idx"
ON "promo_balance_transactions"("user_id", "created_at");
CREATE INDEX "promo_balance_transactions_booking_id_idx"
ON "promo_balance_transactions"("booking_id");
CREATE INDEX "promo_balance_transactions_booking_change_id_idx"
ON "promo_balance_transactions"("booking_change_id");

ALTER TABLE "booking_changes"
ADD CONSTRAINT "booking_changes_source_booking_id_fkey"
FOREIGN KEY ("source_booking_id") REFERENCES "bookings"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_changes"
ADD CONSTRAINT "booking_changes_target_booking_id_fkey"
FOREIGN KEY ("target_booking_id") REFERENCES "bookings"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "promo_balance_transactions"
ADD CONSTRAINT "promo_balance_transactions_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "promo_balance_transactions"
ADD CONSTRAINT "promo_balance_transactions_booking_id_fkey"
FOREIGN KEY ("booking_id") REFERENCES "bookings"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "promo_balance_transactions"
ADD CONSTRAINT "promo_balance_transactions_booking_change_id_fkey"
FOREIGN KEY ("booking_change_id") REFERENCES "booking_changes"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
