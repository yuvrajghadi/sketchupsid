-- ============================================================================
-- Sid's Artverse — Phase 4.7F Migration 0019
-- Mandatory Dual CAS Preconditions, Universal artwork_images Version Trigger,
-- and Admin-Gated Direct URL CAS Update RPC
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Database-Enforced CAS Trigger on ALL artwork_images Path Mutations (NEW-47E-03)
-- ----------------------------------------------------------------------------
-- Any UPDATE changing original_path, display_path, or thumbnail_path MUST
-- atomically increment version by exactly +1. Non-path updates (or untouched
-- artwork metadata updates) do not modify image paths or increment version.
CREATE OR REPLACE FUNCTION public.enforce_artwork_images_version_cas()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.original_path IS DISTINCT FROM OLD.original_path
     OR NEW.display_path IS DISTINCT FROM OLD.display_path
     OR NEW.thumbnail_path IS DISTINCT FROM OLD.thumbnail_path THEN
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
      RAISE EXCEPTION 'CONCURRENT_MODIFICATION: artwork_images path updates require CAS version increment (expected %, got %)',
        OLD.version + 1, NEW.version
        USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_artwork_images_version_cas ON public.artwork_images;
CREATE TRIGGER trg_enforce_artwork_images_version_cas
  BEFORE UPDATE ON public.artwork_images
  FOR EACH ROW EXECUTE FUNCTION public.enforce_artwork_images_version_cas();

-- ----------------------------------------------------------------------------
-- 2. Harden commit_artwork_image_replacement: Require BOTH Version & Path (NEW-47E-02)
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

  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'INVALID_EXPECTED_VERSION: expected_version positive integer is required'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_expected_disp IS NULL
     OR char_length(v_expected_disp) > 512
     OR v_expected_disp ~* '^(data:|blob:|originals/|artwork-originals/)'
     OR v_expected_disp ~ '(\.\.|\\|\x00|%2e)' THEN
    RAISE EXCEPTION 'INVALID_EXPECTED_DISPLAY_PATH: expected_display_path is required and must be a safe display path'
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

  IF v_existing.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected version % but current version is %',
      p_expected_version, v_existing.version
      USING ERRCODE = 'serialization_failure';
  END IF;

  IF v_existing.display_path IS DISTINCT FROM v_expected_disp THEN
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
-- 3. Admin-Gated Direct Image URL CAS Mutation RPC (NEW-47E-03)
-- ----------------------------------------------------------------------------
-- Used when authenticated artist_admin updates an existing artwork display URL
-- directly without uploading a private original binary. Preserves original_path
-- privacy and enforces the exact same row-lock + CAS version increment contract.
CREATE OR REPLACE FUNCTION public.commit_artwork_direct_image_url(
  p_artwork_id UUID,
  p_image_id UUID,
  p_new_display_path TEXT,
  p_expected_version INTEGER,
  p_expected_display_path TEXT
)
RETURNS TABLE (
  id UUID,
  artwork_id UUID,
  display_path TEXT,
  thumbnail_path TEXT,
  version INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, pg_temp
AS $$
DECLARE
  v_new_disp TEXT := NULLIF(trim(COALESCE(p_new_display_path, '')), '');
  v_expected_disp TEXT := NULLIF(trim(COALESCE(p_expected_display_path, '')), '');
  v_existing public.artwork_images%ROWTYPE;
  v_updated public.artwork_images%ROWTYPE;
BEGIN
  IF COALESCE(current_setting('role', TRUE), '') <> 'service_role'
     AND NOT public.is_artist_admin() THEN
    RAISE EXCEPTION 'Only authorized artist administrators may update artwork image paths'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_artwork_id IS NULL OR p_image_id IS NULL THEN
    RAISE EXCEPTION 'artwork_id and image_id are required' USING ERRCODE = 'check_violation';
  END IF;

  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'INVALID_EXPECTED_VERSION: expected_version positive integer is required'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_expected_disp IS NULL
     OR char_length(v_expected_disp) > 512
     OR v_expected_disp ~* '^(data:|blob:|originals/|artwork-originals/)'
     OR v_expected_disp ~ '(\.\.|\\|\x00|%2e)' THEN
    RAISE EXCEPTION 'INVALID_EXPECTED_DISPLAY_PATH: expected_display_path must be a valid display path'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_new_disp IS NULL
     OR char_length(v_new_disp) > 512
     OR v_new_disp ~* '^(data:|blob:|originals/|artwork-originals/)'
     OR v_new_disp ~ '(\.\.|\\|\x00|%2e)'
     OR NOT (
       v_new_disp ~ '^/'
       OR v_new_disp ~* '^https://'
       OR v_new_disp ~* '^(artworks|journal|studio)/[0-9a-f-]+'
     ) THEN
    RAISE EXCEPTION 'INVALID_DISPLAY_PATH: new display path must be a canonical Storage path, static / path, or HTTPS URL'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT *
    INTO v_existing
  FROM public.artwork_images ai
  WHERE ai.id = p_image_id
    AND ai.artwork_id = p_artwork_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARTWORK_IMAGE_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_existing.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected version % but current version is %',
      p_expected_version, v_existing.version
      USING ERRCODE = 'serialization_failure';
  END IF;

  IF v_existing.display_path IS DISTINCT FROM v_expected_disp THEN
    RAISE EXCEPTION 'CONCURRENT_MODIFICATION: expected display_path % does not match current path',
      v_expected_disp
      USING ERRCODE = 'serialization_failure';
  END IF;

  UPDATE public.artwork_images ai
  SET display_path = v_new_disp,
      thumbnail_path = v_new_disp,
      version = ai.version + 1
  WHERE ai.id = p_image_id
    AND ai.artwork_id = p_artwork_id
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
    v_updated.display_path,
    v_updated.thumbnail_path,
    v_updated.version;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_artwork_direct_image_url(UUID, UUID, TEXT, INTEGER, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.commit_artwork_direct_image_url(UUID, UUID, TEXT, INTEGER, TEXT)
  TO authenticated, service_role;
