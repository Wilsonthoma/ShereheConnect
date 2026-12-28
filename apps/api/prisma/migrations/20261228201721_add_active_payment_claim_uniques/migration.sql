-- Fix 4: only one active claim per receipt code.
-- REJECTED claims are still allowed multiple times for audit trail.
CREATE UNIQUE INDEX IF NOT EXISTS "payment_claims_receipt_code_active_key"
  ON "payment_claims" ("receipt_code")
  WHERE "status" IN ('VERIFIED', 'PENDING_REVIEW');

-- Fix 7: only one active claim per exact SMS text (belt and suspenders).
CREATE UNIQUE INDEX IF NOT EXISTS "payment_claims_sms_sha256_active_key"
  ON "payment_claims" ("sms_sha256")
  WHERE "status" IN ('VERIFIED', 'PENDING_REVIEW');