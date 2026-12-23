-- 0016_user_profile.sql
-- Editable profile picture: either custom initials or a small photo (stored inline as a data URL,
-- so it never depends on an expiring storage link). Designation stays per business on the membership.

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_initials VARCHAR(3);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_avatar_url;
ALTER TABLE users ADD CONSTRAINT chk_users_avatar_url
  CHECK (avatar_url IS NULL OR (avatar_url LIKE 'data:image/%' AND LENGTH(avatar_url) <= 300000));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
