-- CreateEnum
CREATE TYPE "VerificationAttemptStatus" AS ENUM ('PENDING', 'CONFIRMED', 'TIMED_OUT', 'REJECTED');

-- CreateTable
CREATE TABLE "payment_verification_attempts" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "receipt_code" VARCHAR(50) NOT NULL,
    "sms_sha256" VARCHAR(64) NOT NULL,
    "amount_kes" INTEGER NOT NULL,
    "status" "VerificationAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "mismatch_reason" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payment_verification_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_verification_attempts_booking_id_idx" ON "payment_verification_attempts"("booking_id");

-- CreateIndex
CREATE INDEX "payment_verification_attempts_receipt_code_idx" ON "payment_verification_attempts"("receipt_code");

-- CreateIndex
CREATE INDEX "payment_verification_attempts_status_expires_at_idx" ON "payment_verification_attempts"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "payment_verification_attempts" ADD CONSTRAINT "payment_verification_attempts_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
