-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0001
-- Extensions & Core Trigger Helpers
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Generic updated_at maintenance trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
