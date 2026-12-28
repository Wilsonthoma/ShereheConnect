-- CreateTable
CREATE TABLE "payment_events" (
    "id" UUID NOT NULL,
    "booking_id" UUID,
    "payment_id" UUID,
    "claim_id" UUID,
    "ledger_id" UUID,
    "event_type" VARCHAR(60) NOT NULL,
    "actor_id" UUID,
    "actor_role" VARCHAR(30),
    "source" VARCHAR(30) NOT NULL DEFAULT 'SYSTEM',
    "receipt_code" VARCHAR(50),
    "amount_kes" INTEGER,
    "reason" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_events_booking_id_created_at_idx" ON "payment_events"("booking_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_events_payment_id_created_at_idx" ON "payment_events"("payment_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_events_claim_id_idx" ON "payment_events"("claim_id");

-- CreateIndex
CREATE INDEX "payment_events_ledger_id_idx" ON "payment_events"("ledger_id");

-- CreateIndex
CREATE INDEX "payment_events_receipt_code_created_at_idx" ON "payment_events"("receipt_code", "created_at");

-- CreateIndex
CREATE INDEX "payment_events_event_type_created_at_idx" ON "payment_events"("event_type", "created_at");

-- CreateIndex
CREATE INDEX "payment_events_created_at_idx" ON "payment_events"("created_at");

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "payment_claims"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "mpesa_ledger_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
