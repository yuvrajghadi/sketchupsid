-- ============================================================================
-- Sid's Artverse — Phase 4.1A Migration 0002
-- Identity, Artist Admin Authorization Helpers, Customers & Addresses
-- ============================================================================

-- 1. Out-of-band Artist Administrators (no public registration into this table)
CREATE TABLE public.admin_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'artist_admin' CHECK (role IN ('artist_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Non-recursive SECURITY DEFINER admin check referencing admin_users only (never user_metadata)
CREATE OR REPLACE FUNCTION public.is_artist_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE id = auth.uid()
      AND is_active = TRUE
      AND role = 'artist_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_artist_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_artist_admin() TO authenticated, service_role;

-- 2. Customers (supports both guest buyers with auth_user_id IS NULL and registered accounts)
CREATE TABLE public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  email TEXT NULL CHECK (email IS NULL OR char_length(email) <= 180),
  phone TEXT NOT NULL CHECK (char_length(regexp_replace(phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15),
  email_verified_at TIMESTAMPTZ NULL,
  phone_verified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helper returning current authenticated customer ID cleanly for non-recursive RLS
CREATE OR REPLACE FUNCTION public.current_customer_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id
  FROM public.customers
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_customer_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_customer_id() TO authenticated, service_role;

-- 3. Saved Customer Delivery Addresses
-- Historical orders always use orders.address_snapshot so address edits never mutate history.
CREATE TABLE public.customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  recipient_name TEXT NOT NULL CHECK (char_length(trim(recipient_name)) BETWEEN 1 AND 120),
  phone TEXT NOT NULL CHECK (char_length(regexp_replace(phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15),
  address_line_1 TEXT NOT NULL CHECK (char_length(trim(address_line_1)) > 0),
  address_line_2 TEXT NULL,
  landmark TEXT NULL,
  city TEXT NOT NULL CHECK (char_length(trim(city)) > 0),
  state TEXT NOT NULL CHECK (char_length(trim(state)) > 0),
  postal_code TEXT NOT NULL CHECK (char_length(trim(postal_code)) BETWEEN 4 AND 12),
  country_code TEXT NOT NULL DEFAULT 'IN' CHECK (char_length(country_code) = 2),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
