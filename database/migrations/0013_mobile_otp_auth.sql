-- 0013_mobile_otp_auth.sql
-- Mobile number + OTP becomes the login identity; email/password become optional legacy fields.

ALTER TABLE users ADD COLUMN IF NOT EXISTS mobile_number VARCHAR(16);
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_mobile_number;
ALTER TABLE users ADD CONSTRAINT chk_users_mobile_number
  CHECK (mobile_number IS NULL OR mobile_number ~ '^\+91[6-9][0-9]{9}$');

-- Backfill from the existing free-text phone. Numbers shared by several accounts are skipped:
-- guessing the owner would hand one person's account to another. Those users link a number after
-- a legacy email sign-in. Platform Super Admins are never reachable by mobile OTP.
WITH normalized AS (
  SELECT id, RIGHT(REGEXP_REPLACE(phone, '\D', '', 'g'), 10) AS local_number
  FROM users
  WHERE mobile_number IS NULL
    AND platform_role <> 'SUPER_ADMIN'
    AND REGEXP_REPLACE(COALESCE(phone, ''), '\D', '', 'g') ~ '^(0|91)?[6-9][0-9]{9}$'
), unambiguous AS (
  SELECT local_number FROM normalized GROUP BY local_number HAVING COUNT(*) = 1
)
UPDATE users u
SET mobile_number = '+91' || n.local_number
FROM normalized n
JOIN unambiguous USING (local_number)
WHERE u.id = n.id
  AND NOT EXISTS (SELECT 1 FROM users x WHERE x.mobile_number = '+91' || n.local_number);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_mobile_number ON users (mobile_number);

CREATE TABLE IF NOT EXISTS auth_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile_number VARCHAR(16) NOT NULL,
  otp_hash VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_otps_mobile_created ON auth_otps (mobile_number, created_at DESC);

ALTER TABLE auth_otps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS backend_only_policy ON auth_otps;
CREATE POLICY backend_only_policy ON auth_otps
  USING (current_user NOT IN ('anon', 'authenticated'))
  WITH CHECK (current_user NOT IN ('anon', 'authenticated'));
