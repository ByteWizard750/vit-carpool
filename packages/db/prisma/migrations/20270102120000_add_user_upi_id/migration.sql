-- Add optional UPI settlement ID column for 1-tap post-boarding settlement
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "upi_id" VARCHAR(100);
