UPDATE "subscription_plans"
SET "is_active" = false,
    "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'STARTER';
