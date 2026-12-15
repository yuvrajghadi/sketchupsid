-- ============================================================================
-- Sid's Artverse — Phase 4.3D.2 Migration 0014
-- Two-Bucket Supabase Storage Setup & Least-Privilege Object Policies
-- ============================================================================
-- Buckets:
--   1. artwork-public    (public = TRUE,  5 MiB limit,  jpeg/png/webp)
--   2. artwork-originals (public = FALSE, 15 MiB limit, jpeg/png/webp)
--
-- Security Model:
--   - Anonymous and ordinary authenticated users have READ-ONLY access to
--     canonical public derivative paths in artwork-public.
--   - Direct client uploads, updates, and deletes on storage.objects are
--     disallowed for anon and authenticated roles; all privileged mutations
--     execute via Edge Functions (service_role) after JWT + is_artist_admin()
--     verification against public.admin_users.
--   - artwork-originals has zero public or direct client access policies;
--     archival originals are served solely via short-lived admin signed URLs.
--   - On hosted Supabase where storage.buckets / storage.objects are owned by
--     supabase_storage_admin, owner-only policy DDL is guarded cleanly and
--     documented for Dashboard / storage-owner provisioning.
-- ============================================================================

DO $$
DECLARE
  v_buckets_owner TEXT;
  v_objects_owner TEXT;
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE 'storage schema tables not present; skipping Storage setup.';
    RETURN;
  END IF;

  SELECT pg_get_userbyid(c.relowner)
  INTO v_buckets_owner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage' AND c.relname = 'buckets';

  SELECT pg_get_userbyid(c.relowner)
  INTO v_objects_owner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage' AND c.relname = 'objects';

  -- Ensure local PG shim has file_size_limit / allowed_mime_types when owned by current_user
  IF v_buckets_owner = current_user THEN
    EXECUTE 'ALTER TABLE storage.buckets ADD COLUMN IF NOT EXISTS file_size_limit BIGINT NULL';
    EXECUTE 'ALTER TABLE storage.buckets ADD COLUMN IF NOT EXISTS allowed_mime_types TEXT[] NULL';
  END IF;

  -- Configure the two canonical artwork Storage buckets
  BEGIN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES
      (
        'artwork-public',
        'artwork-public',
        TRUE,
        5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
      ),
      (
        'artwork-originals',
        'artwork-originals',
        FALSE,
        15728640,
        ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
      )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Current role (%) lacks privilege to upsert storage.buckets (owner: %); provision artwork-public & artwork-originals via Supabase Dashboard.',
      current_user, v_buckets_owner;
  END;

  -- Narrowly scoped storage.objects RLS policies (requires table ownership)
  IF v_objects_owner = current_user THEN
    EXECUTE 'ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY';

    -- Remove any legacy policies if migrating an existing local cluster
    EXECUTE 'DROP POLICY IF EXISTS public_media_read ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS admin_storage_all ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS artwork_public_read ON storage.objects';

    -- Least-privilege table grants: anon & authenticated get SELECT only (no direct client writes)
    EXECUTE 'REVOKE ALL ON storage.buckets, storage.objects FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON storage.objects TO anon, authenticated';
    EXECUTE 'GRANT ALL ON storage.buckets, storage.objects TO service_role';

    -- Public reads strictly limited to canonical UUID derivative paths in artwork-public
    EXECUTE $policy$
      CREATE POLICY artwork_public_read ON storage.objects
        FOR SELECT TO anon, authenticated
        USING (
          bucket_id = 'artwork-public'
          AND name ~ '^(artworks/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(thumb|display)\.webp|journal/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/display\.webp|studio/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/display\.webp)$'
        )
    $policy$;
  ELSE
    RAISE NOTICE 'storage.objects is owned by % (current_user=%). Apply artwork_public_read policy via Supabase Dashboard / Storage Owner.',
      v_objects_owner, current_user;
  END IF;
END
$$;
