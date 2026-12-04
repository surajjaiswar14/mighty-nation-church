-- ====================================================
-- MIGHTY NATION CHURCH - SUPABASE DATABASE SCHEMA
-- Run this in your Supabase SQL Editor
-- ====================================================

-- 1. LIVE CHURCH CONFIGURATION TABLE (Public Read, Admin Write via RPC)
CREATE TABLE IF NOT EXISTS church_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  config JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE church_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read church config" ON church_config;
CREATE POLICY "Public can read church config"
  ON church_config FOR SELECT
  USING (true);

-- Enable Realtime updates for live website config changes
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE church_config;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. PRAYER REQUESTS TABLE (Public Insert, Admin Read/Update/Delete via RPC)
CREATE TABLE IF NOT EXISTS prayer_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  phone_number TEXT,
  email TEXT,
  prayer_request TEXT NOT NULL,
  permission_to_contact BOOLEAN DEFAULT true,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'prayed', 'archived')),
  admin_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE prayer_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can insert prayer requests" ON prayer_requests;
CREATE POLICY "Public can insert prayer requests"
  ON prayer_requests FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users can select prayer requests" ON prayer_requests;
DROP POLICY IF EXISTS "Authenticated users can update prayer requests" ON prayer_requests;

-- 3. CONTACT MESSAGES TABLE (Public Insert, Admin Read/Update/Delete via RPC)
CREATE TABLE IF NOT EXISTS contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  subject TEXT,
  message TEXT NOT NULL,
  status TEXT DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'replied')),
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE contact_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can insert contact messages" ON contact_messages;
CREATE POLICY "Public can insert contact messages"
  ON contact_messages FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated users can select contact messages" ON contact_messages;

-- 4. ADMIN PASSCODE VERIFICATION HELPER & SECURE RPC FUNCTIONS
CREATE OR REPLACE FUNCTION is_valid_admin_passcode(admin_passcode TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(COALESCE(admin_passcode, '')) = 'NISHA@144';
$$;

CREATE OR REPLACE FUNCTION save_church_config(admin_passcode TEXT, new_config JSONB)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  saved_at TIMESTAMPTZ := now();
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  INSERT INTO church_config (id, config, updated_at)
  VALUES ('default', new_config, saved_at)
  ON CONFLICT (id) DO UPDATE
    SET config = EXCLUDED.config,
        updated_at = saved_at;

  RETURN saved_at;
END;
$$;

CREATE OR REPLACE FUNCTION reset_church_config(admin_passcode TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  DELETE FROM church_config WHERE id = 'default';
END;
$$;

CREATE OR REPLACE FUNCTION admin_get_prayer_requests(admin_passcode TEXT)
RETURNS SETOF prayer_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT * FROM prayer_requests
  ORDER BY created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION admin_update_prayer_status(
  admin_passcode TEXT,
  request_id UUID,
  new_status TEXT,
  new_notes TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE prayer_requests
  SET status = new_status,
      admin_notes = COALESCE(new_notes, admin_notes)
  WHERE id = request_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_delete_prayer_request(admin_passcode TEXT, request_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  DELETE FROM prayer_requests WHERE id = request_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_get_contact_messages(admin_passcode TEXT)
RETURNS SETOF contact_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT * FROM contact_messages
  ORDER BY created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION admin_update_contact_status(
  admin_passcode TEXT,
  message_id UUID,
  new_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE contact_messages
  SET status = new_status
  WHERE id = message_id;
END;
$$;

CREATE OR REPLACE FUNCTION admin_delete_contact_message(admin_passcode TEXT, message_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_valid_admin_passcode(admin_passcode) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  DELETE FROM contact_messages WHERE id = message_id;
END;
$$;

GRANT EXECUTE ON FUNCTION save_church_config(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION reset_church_config(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_get_prayer_requests(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_update_prayer_status(TEXT, UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_delete_prayer_request(TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_get_contact_messages(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_update_contact_status(TEXT, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_delete_contact_message(TEXT, UUID) TO anon, authenticated;

-- 5. SUPABASE STORAGE BUCKET FOR DIRECT PHOTO UPLOADS
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'church-media',
  'church-media',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
  SET public = true,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS "Public can view church media" ON storage.objects;
CREATE POLICY "Public can view church media"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'church-media');

DROP POLICY IF EXISTS "Allow uploads to church media" ON storage.objects;
CREATE POLICY "Allow uploads to church media"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'church-media');

DROP POLICY IF EXISTS "Allow updates to church media" ON storage.objects;
CREATE POLICY "Allow updates to church media"
  ON storage.objects FOR UPDATE
  USING (bucket_id = 'church-media')
  WITH CHECK (bucket_id = 'church-media');
