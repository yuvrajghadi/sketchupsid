-- ============================================================================
-- Sid's Artverse — Phase 4.7D Migration 0018
-- Artwork Media Upload Idempotency, Optimistic Replacement Concurrency (CAS),
-- Primary Image Uniqueness, and Reference-Checked Cleanup Support
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Add Optimistic Concurrency Version to artwork_images & Public Projection
-- ----------------------------------------------------------------------------
ALTER TABLE public.artwork_images
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1
  CHECK (version >= 1);

ALTER TABLE public.public_artwork_image_catalogue
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1
  CHECK (version >= 1);

-- Prevent duplicate primary (sort_order = 0) image records per artwork
CREATE UNIQUE INDEX IF NOT EXISTS artwork_images_primary_sort0_uidx
  ON public.artwork_images (artwork_id)
  WHERE sort_order = 0;

CREATE OR REPLACE FUNCTION public.sync_public_artwork_image_catalogue()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.public_artwork_image_catalogue WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public.public_artwork_image_catalogue (
    id, artwork_id, display_path, thumbnail_path, alt_text,
    natural_width, natural_height, sort_order, created_at, version
  ) VALUES (
    NEW.id, NEW.artwork_id, NEW.display_path, NEW.thumbnail_path, NEW.alt_text,
    NEW.natural_width, NEW.natural_height, NEW.sort_order, NEW.created_at, NEW.version
  )
  ON CONFLICT (id) DO UPDATE SET
    artwork_id = EXCLUDED.artwork_id,
    display_path = EXCLUDED.display_path,
    thumbnail_path = EXCLUDED.thumbnail_path,
    alt_text = EXCLUDED.alt_text,
    natural_width = EXCLUDED.natural_width,
    natural_height = EXCLUDED.natural_height,
    sort_order = EXCLUDED.sort_order,
    version = EXCLUDED.version;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_public_artwork_image_catalogue() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_public_artwork_image_catalogue() TO service_role;

UPDATE public.public_artwork_image_catalogue c
SET version = ai.version
FROM public.artwork_images ai
WHERE ai.id = c.id
  AND c.version IS DISTINCT FROM ai.version;

-- Append version column while preserving existing column order and security_invoker = true
CREATE OR REPLACE VIEW public.public_artwork_images
WITH (security_invoker = true) AS
SELECT
  pai.id,
  pai.artwork_id,
  pai.display_path,
  pai.thumbnail_path,
  pai.alt_text,
  pai.natural_width,
  pai.natural_height,
  pai.sort_order,
  pai.created_at,
  pai.version
FROM public.public_artwork_image_catalogue pai
JOIN public.artworks a ON a.id = pai.artwork_id
WHERE a.is_archived = FALSE;

REVOKE ALL ON public.public_artwork_images FROM PUBLIC;
GRANT SELECT ON public.public_artwork_images TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Private Upload Idempotency State Table (C-01)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.artwork_upload_idempotency (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id UUID NOT NULL,
  artwork_id UUID NOT NULL REFERENCES public.artworks(id) ON DELETE CASCADE,
  idempotency_key UUID NOT NULL,
  payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  image_id UUID NULL,
  original_path TEXT NULL,
  display_path TEXT NULL,
  thumbnail_path TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT artwork_upload_idempotency_scope_uniq
    UNIQUE (admin_user_id, artwork_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS artwork_upload_idempotency_expires_idx
  ON private.artwork_upload_idempotency (expires_at ASC);

ALTER TABLE private.artwork_upload_idempotency ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON private.artwork_upload_idempotency FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.artwork_upload_idempotency TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Service-Role RPC: Begin / Verify Artwork Upload Idempotency (C-01)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_artwork_upload_idempotency(
  p_admin_user_id UUID,
  p_artwork_id UUID,
  p_idempotency_key UUID,
  p_payload_hash TEXT,
  p_ttl_seconds INTEGER DEFAULT 86400,
  p_stale_in_progress_seconds INTEGER DEFAULT 300
)
RETURNS TABLE (
  outcome TEXT,
  image_id UUID,
  artwork_id UUID,
  original_path TEXT,
  display_path TEXT,
  thumbnail_path TEXT,
  alt_text TEXT,
  natural_width INTEGER,
  natural_height INTEGER,
  sort_order INTEGER,
  created_at TIMESTAMPTZ,
  version INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_hash TEXT := lower(trim(COALESCE(p_payload_hash, '')));
  v_ttl INTEGER := GREATEST(60, LEAST(2592000, COALESCE(p_ttl_seconds, 86400)));
  v_stale_secs INTEGER := GREATEST(10, LEAST(86400, COALESCE(p_stale_in_progress_seconds, 300)));
  v_artwork_exists BOOLEAN;
  v_rec private.artwork_upload_idempotency%ROWTYPE;
  v_img public.artwork_images%ROWTYPE;
BEGIN
  IF p_admin_user_id IS NULL OR p_artwork_id IS NULL OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'admin_user_id, artwork_id, and idempotency_key are required'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'payload_hash must be a lowercase 64-character SHA-256 hex string'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.artworks a WHERE a.id = p_artwork_id)
    INTO v_artwork_exists;
  IF NOT v_artwork_exists THEN
    RAISE EXCEPTION 'ARTWORK_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  -- Bounded opportunistic cleanup of long-expired idempotency rows
  WITH expired_rows AS (
    SELECT r.id
    FROM private.artwork_upload_idempotency r
    WHERE r.expires_at < NOW() - INTERVAL '1 hour'
    ORDER BY r.expires_at ASC
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM private.artwork_upload_idempotency r
  USING expired_rows e
  WHERE r.id = e.id;

  -- Transaction-scoped serialization per (admin_user_id, artwork_id, idempotency_key)
  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      p_admin_user_id::text || ':' || p_artwork_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  SELECT *
    INTO v_rec
  FROM private.artwork_upload_idempotency r
  WHERE r.admin_user_id = p_admin_user_id
    AND r.artwork_id = p_artwork_id
    AND r.idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO private.artwork_upload_idempotency (
      admin_user_id, artwork_id, idempotency_key, payload_hash, status, expires_at
    ) VALUES (
      p_admin_user_id, p_artwork_id, p_idempotency_key, v_hash, 'in_progress',
      NOW() + make_interval(secs => v_ttl)
    );

    RETURN QUERY
    SELECT 'acquired'::TEXT, NULL::UUID, p_artwork_id,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
      NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
    RETURN;
  END IF;

  IF v_rec.payload_hash IS DISTINCT FROM v_hash THEN
    RETURN QUERY
    SELECT 'conflict'::TEXT, NULL::UUID, p_artwork_id,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
      NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
    RETURN;
  END IF;

  IF v_rec.status = 'completed' THEN
    IF v_rec.expires_at <= NOW() THEN
      RETURN QUERY
      SELECT 'expired'::TEXT, NULL::UUID, p_artwork_id,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
        NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
      RETURN;
    END IF;

    IF v_rec.image_id IS NOT NULL THEN
      SELECT *
        INTO v_img
      FROM public.artwork_images ai
      WHERE ai.id = v_rec.image_id
        AND ai.artwork_id = p_artwork_id;
    END IF;

    -- Never return cached success if DB row or canonical Storage paths are incomplete
    IF NOT FOUND
       OR NULLIF(trim(COALESCE(v_img.original_path, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(v_img.display_path, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(v_img.thumbnail_path, '')), '') IS NULL THEN
      UPDATE private.artwork_upload_idempotency r
      SET status = 'failed',
          updated_at = NOW()
      WHERE r.id = v_rec.id;

      RETURN QUERY
      SELECT 'incomplete'::TEXT, NULL::UUID, p_artwork_id,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
        NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
      RETURN;
    END IF;

    RETURN QUERY
    SELECT
      'replay'::TEXT,
      v_img.id,
      v_img.artwork_id,
      v_img.original_path,
      v_img.display_path,
      v_img.thumbnail_path,
      v_img.alt_text,
      v_img.natural_width,
      v_img.natural_height,
      v_img.sort_order,
      v_img.created_at,
      v_img.version;
    RETURN;
  END IF;

  IF v_rec.status = 'in_progress' THEN
    IF v_rec.updated_at > NOW() - make_interval(secs => v_stale_secs) THEN
      RETURN QUERY
      SELECT 'in_progress'::TEXT, NULL::UUID, p_artwork_id,
        NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
        NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
      RETURN;
    END IF;

    -- Reclaim stale/interrupted operation
    UPDATE private.artwork_upload_idempotency r
    SET status = 'in_progress',
        image_id = NULL,
        original_path = NULL,
        display_path = NULL,
        thumbnail_path = NULL,
        updated_at = NOW(),
        expires_at = NOW() + make_interval(secs => v_ttl)
    WHERE r.id = v_rec.id;

    RETURN QUERY
    SELECT 'acquired'::TEXT, NULL::UUID, p_artwork_id,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
      NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
    RETURN;
  END IF;

  -- v_rec.status = 'failed'
  IF v_rec.expires_at <= NOW() THEN
    RETURN QUERY
    SELECT 'expired'::TEXT, NULL::UUID, p_artwork_id,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
      NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
    RETURN;
  END IF;

  UPDATE private.artwork_upload_idempotency r
  SET status = 'in_progress',
      image_id = NULL,
      original_path = NULL,
      display_path = NULL,
      thumbnail_path = NULL,
      updated_at = NOW(),
      expires_at = NOW() + make_interval(secs => v_ttl)
  WHERE r.id = v_rec.id;

  RETURN QUERY
  SELECT 'acquired'::TEXT, NULL::UUID, p_artwork_id,
    NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
    NULL::INTEGER, NULL::INTEGER, NULL::INTEGER, NULL::TIMESTAMPTZ, NULL::INTEGER;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_artwork_upload_idempotency(UUID, UUID, UUID, TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_artwork_upload_idempotency(UUID, UUID, UUID, TEXT, INTEGER, INTEGER)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Service-Role RPC: Finalize or Fail Artwork Upload Idempotency (C-01)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_artwork_upload_idempotency(
  p_admin_user_id UUID,
  p_artwork_id UUID,
  p_idempotency_key UUID,
  p_payload_hash TEXT,
  p_image_id UUID,
  p_original_path TEXT,
  p_display_path TEXT,
  p_thumbnail_path TEXT,
  p_alt_text TEXT DEFAULT NULL,
  p_natural_width INTEGER DEFAULT NULL,
  p_natural_height INTEGER DEFAULT NULL,
  p_sort_order INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  artwork_id UUID,
  original_path TEXT,
  display_path TEXT,
  thumbnail_path TEXT,
  alt_text TEXT,
  natural_width INTEGER,
  natural_height INTEGER,
  sort_order INTEGER,
  created_at TIMESTAMPTZ,
  version INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_hash TEXT := lower(trim(COALESCE(p_payload_hash, '')));
  v_orig TEXT := NULLIF(trim(COALESCE(p_original_path, '')), '');
  v_disp TEXT := NULLIF(trim(COALESCE(p_display_path, '')), '');
  v_thumb TEXT := NULLIF(trim(COALESCE(p_thumbnail_path, '')), '');
  v_rec private.artwork_upload_idempotency%ROWTYPE;
  v_img public.artwork_images%ROWTYPE;
BEGIN
  IF p_admin_user_id IS NULL OR p_artwork_id IS NULL OR p_idempotency_key IS NULL OR p_image_id IS NULL THEN
    RAISE EXCEPTION 'admin_user_id, artwork_id, idempotency_key, and image_id are required'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_orig IS NULL OR v_disp IS NULL OR v_thumb IS NULL THEN
    RAISE EXCEPTION 'original_path, display_path, and thumbnail_path are required'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT *
    INTO v_rec
  FROM private.artwork_upload_idempotency r
  WHERE r.admin_user_id = p_admin_user_id
    AND r.artwork_id = p_artwork_id
    AND r.idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF NOT FOUND OR v_rec.status <> 'in_progress' OR v_rec.payload_hash IS DISTINCT FROM v_hash THEN
    RAISE EXCEPTION 'IDEMPOTENCY_STATE_INVALID' USING ERRCODE = 'serialization_failure';
  END IF;

  INSERT INTO public.artwork_images (
    id, artwork_id, original_path, display_path, thumbnail_path,
    alt_text, natural_width, natural_height, sort_order, version
  ) VALUES (
    p_image_id, p_artwork_id, v_orig, v_disp, v_thumb,
    p_alt_text, p_natural_width, p_natural_height, COALESCE(p_sort_order, 0), 1
  )
  RETURNING * INTO v_img;

  UPDATE private.artwork_upload_idempotency r
  SET status = 'completed',
      image_id = v_img.id,
      original_path = v_img.original_path,
      display_path = v_img.display_path,
      thumbnail_path = v_img.thumbnail_path,
      updated_at = NOW()
  WHERE r.id = v_rec.id;

  RETURN QUERY
  SELECT
    v_img.id,
    v_img.artwork_id,
    v_img.original_path,
    v_img.display_path,
    v_img.thumbnail_path,
    v_img.alt_text,
    v_img.natural_width,
    v_img.natural_height,
    v_img.sort_order,
    v_img.created_at,
    v_img.version;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_artwork_upload_idempotency(UUID, UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_artwork_upload_idempotency(UUID, UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER)
  TO service_role;

CREATE OR REPLACE FUNCTION public.fail_artwork_upload_idempotency(
  p_admin_user_id UUID,
  p_artwork_id UUID,
  p_idempotency_key UUID,
  p_payload_hash TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_hash TEXT := lower(trim(COALESCE(p_payload_hash, '')));
  v_updated INTEGER := 0;
BEGIN
  UPDATE private.artwork_upload_idempotency
  SET status = 'failed',
      updated_at = NOW()
  WHERE admin_user_id = p_admin_user_id
    AND artwork_id = p_artwork_id
    AND idempotency_key = p_idempotency_key
    AND payload_hash = v_hash
    AND status = 'in_progress';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.fail_artwork_upload_idempotency(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_artwork_upload_idempotency(UUID, UUID, UUID, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Service-Role RPC: Atomic Conditional Replacement (CAS) (C-02)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.commit_artwork_image_replacement(
  p_image_id UUID,
  p_new_original_path TEXT,
  p_new_display_path TEXT,
  p_new_thumbnail_path TEXT,
  p_alt_text TEXT DEFAULT NULL,
  p_natural_width INTEGER DEFAULT NULL,
  p_natural_height INTEGER DEFAULT NULL,
  p_expected_version INTEGER DEFAULT NULL,
  p_expected_display_path TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  artwork_id UUID,
  original_path TEXT,
  display_path TEXT,
  thumbnail_path TEXT,
  alt_text TEXT,
  natural_width INTEGER,
  natural_height INTEGER,
  sort_order INTEGER,
  created_at TIMESTAMPTZ,
  version INTEGER,
  old_original_path TEXT,
  old_display_path TEXT,
  old_thumbnail_path TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_orig TEXT := NULLIF(trim(COALESCE(p_new_original_path, '')), '');
  v_disp TEXT := NULLIF(trim(COALESCE(p_new_display_path, '')), '');
  v_thumb TEXT := NULLIF(trim(COALESCE(p_new_thumbnail_path, '')), '');
  v_expected_disp TEXT := NULLIF(trim(COALESCE(p_expected_display_path, '')), '');
  v_existing public.artwork_images%ROWTYPE;
  v_updated public.artwork_images%ROWTYPE;
BEGIN
  IF p_image_id IS NULL THEN
    RAISE EXCEPTION 'image_id is required' USING ERRCODE = 'check_violation';
  END IF;

  IF v_orig IS NULL OR v_disp IS NULL OR v_thumb IS NULL THEN
    RAISE EXCEPTION 'new_original_path, new_display_path, and new_thumbnail_path are required'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_expected_version IS NULL AND v_expected_disp IS NULL THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected_version or expected_display_path precondition is required'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT *
    INTO v_existing
  FROM public.artwork_images ai
  WHERE ai.id = p_image_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTWORK_IMAGE_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  IF p_expected_version IS NOT NULL AND v_existing.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected version % but current version is %',
      p_expected_version, v_existing.version
      USING ERRCODE = 'serialization_failure';
  END IF;

  IF v_expected_disp IS NOT NULL AND v_existing.display_path IS DISTINCT FROM v_expected_disp THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected display_path % does not match current path',
      v_expected_disp
      USING ERRCODE = 'serialization_failure';
  END IF;

  UPDATE public.artwork_images ai
  SET original_path = v_orig,
      display_path = v_disp,
      thumbnail_path = v_thumb,
      alt_text = COALESCE(p_alt_text, ai.alt_text),
      natural_width = COALESCE(p_natural_width, ai.natural_width),
      natural_height = COALESCE(p_natural_height, ai.natural_height),
      version = ai.version + 1
  WHERE ai.id = p_image_id
    AND ai.version = v_existing.version
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: row modified concurrently'
      USING ERRCODE = 'serialization_failure';
  END IF;

  RETURN QUERY
  SELECT
    v_updated.id,
    v_updated.artwork_id,
    v_updated.original_path,
    v_updated.display_path,
    v_updated.thumbnail_path,
    v_updated.alt_text,
    v_updated.natural_width,
    v_updated.natural_height,
    v_updated.sort_order,
    v_updated.created_at,
    v_updated.version,
    v_existing.original_path,
    v_existing.display_path,
    v_existing.thumbnail_path;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_artwork_image_replacement(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_artwork_image_replacement(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, TEXT)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Service-Role RPC: Reference Check Before Retrying Artwork Cleanup (C-03)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.find_referenced_artwork_paths(
  p_paths TEXT[]
)
RETURNS TABLE (
  referenced_path TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH candidates AS (
    SELECT DISTINCT trim(p) AS path
    FROM unnest(COALESCE(p_paths, ARRAY[]::TEXT[])) AS p
    WHERE NULLIF(trim(p), '') IS NOT NULL
  )
  SELECT DISTINCT c.path AS referenced_path
  FROM candidates c
  WHERE EXISTS (
    SELECT 1
    FROM public.artwork_images ai
    WHERE ai.original_path = c.path
       OR ai.display_path = c.path
       OR ai.thumbnail_path = c.path
  )
  OR EXISTS (
    SELECT 1
    FROM public.public_artwork_image_catalogue pac
    WHERE pac.display_path = c.path
       OR pac.thumbnail_path = c.path
  );
$$;

REVOKE ALL ON FUNCTION public.find_referenced_artwork_paths(TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_referenced_artwork_paths(TEXT[])
  TO service_role;
