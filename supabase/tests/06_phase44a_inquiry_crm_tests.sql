-- ============================================================================
-- Phase 4.4A Inquiry CRM Security, Delete Preservation & Transactional RPC Tests
-- Runs on isolated PostgreSQL cluster after 0001..0015.
-- ============================================================================

\set ON_ERROR_STOP on

-- 1. Seed prerequisite artwork, archived artwork, admin user, and authenticated customer
DO $$
DECLARE
  v_admin_id UUID := '11111111-1111-1111-1111-111111111111';
  v_cust_auth_id UUID := '44444444-4444-4444-8444-444444444444';
  v_art_id UUID := 'a0000001-0000-4000-8000-000000000001';
  v_arch_art_id UUID := 'a0000001-0000-4000-8000-000000000099';
  v_rec RECORD;
  v_rec2 RECORD;
  v_dup RECORD;
  v_err BOOLEAN;
  v_cust_cnt INTEGER;
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES
    (v_admin_id, 'sid-admin@example.com'),
    (v_cust_auth_id, 'registered-buyer@example.com')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.admin_users (id, role, is_active)
  VALUES (v_admin_id, 'artist_admin', TRUE)
  ON CONFLICT (id) DO UPDATE SET is_active = TRUE;

  -- Authenticated customer sharing phone digits with upcoming guest inquiry (must stay isolated)
  INSERT INTO public.customers (id, auth_user_id, full_name, email, phone)
  VALUES ('c0000001-0000-4000-8000-000000000001', v_cust_auth_id, 'Registered Buyer', 'registered-buyer@example.com', '+91 98200 77777')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.artworks (id, slug, title, availability_status, base_price_paise, is_archived)
  VALUES
    (v_art_id, 'phase44a-monsoon', 'Phase 44A Monsoon', 'available', 2400000, FALSE),
    (v_arch_art_id, 'phase44a-archived', 'Phase 44A Archived', 'sold', 1200000, TRUE)
  ON CONFLICT (id) DO NOTHING;

  -- Test submit_public_inquiry as service_role equivalent:
  -- A) Valid framed artwork inquiry (links new guest customer + inserts inquiry_framing_configs)
  SELECT * INTO v_rec
  FROM public.submit_public_inquiry(
    p_customer_name => 'Meera Nair',
    p_phone => '+91 98200 77777',
    p_email => 'meera@example.com',
    p_inquiry_type => 'artwork',
    p_artwork_id => v_art_id,
    p_subject => 'Phase 44A Monsoon',
    p_message => 'Please share framing delivery timeline.',
    p_source => 'website',
    p_idempotency_key => 'idem-44a-1',
    p_rate_limit_key => 'rl-bucket-44a',
    p_rate_limit_max => 2,
    p_rate_limit_window_seconds => 900,
    p_framing_snapshot => '{"selectedFrameSKU":"OAK-NAT-03","matboardWidth":1.5}'::jsonb,
    p_estimated_total_paise => 2750000
  );
  ASSERT v_rec.id IS NOT NULL AND v_rec.deduplicated = FALSE, 'CRM-01 FAILED: Inquiry creation failed';
  ASSERT v_rec.customer_id <> 'c0000001-0000-4000-8000-000000000001',
    'CRM-02 FAILED: Guest submission must NEVER auto-link onto authenticated buyer customer row';

  -- B) Idempotent replay with same key must NOT increment rate limit or duplicate inquiry
  SELECT * INTO v_dup
  FROM public.submit_public_inquiry(
    p_customer_name => 'Meera Nair',
    p_phone => '+91 98200 77777',
    p_email => 'meera@example.com',
    p_inquiry_type => 'artwork',
    p_artwork_id => v_art_id,
    p_subject => 'Phase 44A Monsoon',
    p_message => 'Please share framing delivery timeline.',
    p_source => 'website',
    p_idempotency_key => 'idem-44a-1',
    p_rate_limit_key => 'rl-bucket-44a',
    p_rate_limit_max => 2,
    p_rate_limit_window_seconds => 900,
    p_framing_snapshot => '{"selectedFrameSKU":"OAK-NAT-03","matboardWidth":1.5}'::jsonb,
    p_estimated_total_paise => 2750000
  );
  ASSERT v_dup.id = v_rec.id AND v_dup.deduplicated = TRUE, 'CRM-03 FAILED: Idempotency replay failed';

  -- C) Second unique submission (commission with NULL artwork_id) reuses existing guest customer record
  SELECT * INTO v_rec2
  FROM public.submit_public_inquiry(
    p_customer_name => 'Meera Nair',
    p_phone => '+91 98200 77777',
    p_email => 'meera@example.com',
    p_inquiry_type => 'commission',
    p_artwork_id => NULL,
    p_subject => 'Bespoke Commission (Oil on Linen)',
    p_message => 'Looking for a 36x48 canvas piece.',
    p_medium_request => 'Oil on Linen',
    p_requested_width => 36,
    p_requested_height => 48,
    p_source => 'whatsapp',
    p_idempotency_key => 'idem-44a-2',
    p_rate_limit_key => 'rl-bucket-44a',
    p_rate_limit_max => 2,
    p_rate_limit_window_seconds => 900
  );
  ASSERT v_rec2.customer_id = v_rec.customer_id AND v_rec2.artwork_id IS NULL AND v_rec2.deduplicated = FALSE,
    'CRM-04 FAILED: Commission NULL artwork_id or repeat guest customer linking failed';

  SELECT count(*) INTO v_cust_cnt FROM public.customers WHERE regexp_replace(phone, '[^0-9]', '', 'g') = '919820077777';
  ASSERT v_cust_cnt = 2, 'CRM-05 FAILED: Expected 1 auth buyer + 1 shared guest customer';

  -- D) Archived artwork rejection
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Visitor',
      p_phone => '+91 98200 12345',
      p_artwork_id => v_arch_art_id,
      p_message => 'Should reject archived',
      p_rate_limit_key => 'rl-other-bucket',
      p_rate_limit_max => 5
    );
  EXCEPTION WHEN no_data_found THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-06 FAILED: Archived artwork inquiry must be rejected';

  -- E) Rate limit rejection on 3rd submission in bucket max=2
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry(
      p_customer_name => 'Meera Nair',
      p_phone => '+91 98200 77777',
      p_inquiry_type => 'general',
      p_message => 'Rate limited attempt',
      p_idempotency_key => 'idem-44a-3',
      p_rate_limit_key => 'rl-bucket-44a',
      p_rate_limit_max => 2,
      p_rate_limit_window_seconds => 900
    );
  EXCEPTION WHEN raise_exception THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-07 FAILED: Rate limit threshold must reject 3rd unique request';

  -- F) Archiving and deleting artwork preserves customer_inquiries & framing snapshots cleanly
  UPDATE public.artworks SET is_archived = TRUE WHERE id = v_art_id;
  DELETE FROM public.artworks WHERE id = v_art_id;
  ASSERT EXISTS (
    SELECT 1 FROM public.customer_inquiries WHERE id = v_rec.id AND artwork_id IS NULL
  ), 'CRM-08 FAILED: Inquiry must survive artwork deletion with NULL artwork_id';
  ASSERT EXISTS (
    SELECT 1 FROM public.inquiry_framing_configs WHERE inquiry_id = v_rec.id AND artwork_id IS NULL AND estimated_total_paise = 2750000
  ), 'CRM-09 FAILED: Framing config snapshot must survive artwork deletion';
END
$$;

-- 2. Verify ANON cannot execute RPC, read/write tables, or touch private schema
BEGIN;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_err BOOLEAN;
BEGIN
  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.customer_inquiries;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-10 FAILED: anon must not select customer_inquiries';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.inquiry_framing_configs;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-11 FAILED: anon must not select inquiry_framing_configs';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry('Hacker', '+919999999999', NULL, 'general', NULL, NULL, 'Bypass');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-12 FAILED: anon must not execute submit_public_inquiry directly';
END
$$;
ROLLBACK;

-- 3. Verify AUTHENTICATED NON-ADMIN cannot read/write inquiries, framing configs, or execute RPC
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_err BOOLEAN;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.customer_inquiries;
  ASSERT v_cnt = 0, 'CRM-13 FAILED: authenticated non-admin must see 0 inquiries';

  SELECT count(*) INTO v_cnt FROM public.inquiry_framing_configs;
  ASSERT v_cnt = 0, 'CRM-14 FAILED: authenticated non-admin must see 0 framing configs';

  v_err := FALSE;
  BEGIN
    PERFORM * FROM public.submit_public_inquiry('Bypass', '+919999999999', NULL, 'general', NULL, NULL, 'Bypass');
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-15 FAILED: authenticated non-admin must not execute submit_public_inquiry';
END
$$;
ROLLBACK;

-- 4. Verify ARTIST ADMIN can read & update all 7 statuses + internal_notes, but CANNOT DELETE inquiries or mutate framing configs
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

DO $$
DECLARE
  v_inq_id UUID;
  v_err BOOLEAN;
  v_fc_cnt INTEGER;
  v_st TEXT;
  v_statuses TEXT[] := ARRAY['new','contacted','awaiting_customer','quoted','converted','closed','spam'];
BEGIN
  SELECT id INTO v_inq_id FROM public.customer_inquiries WHERE idempotency_key = 'idem-44a-1' LIMIT 1;
  ASSERT v_inq_id IS NOT NULL, 'CRM-16 FAILED: Admin must see submitted inquiries';

  SELECT count(*) INTO v_fc_cnt FROM public.inquiry_framing_configs WHERE inquiry_id = v_inq_id;
  ASSERT v_fc_cnt = 1, 'CRM-17 FAILED: Admin must read inquiry_framing_configs';

  FOREACH v_st IN ARRAY v_statuses LOOP
    UPDATE public.customer_inquiries
      SET status = v_st, internal_notes = 'CRM stage: ' || v_st
      WHERE id = v_inq_id;
  END LOOP;

  -- Unauthorized DELETE must be rejected even for artist_admin
  v_err := FALSE;
  BEGIN
    DELETE FROM public.customer_inquiries WHERE id = v_inq_id;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-18 FAILED: DELETE on customer_inquiries must be revoked from authenticated';

  v_err := FALSE;
  BEGIN
    DELETE FROM public.inquiry_framing_configs WHERE inquiry_id = v_inq_id;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-19 FAILED: DELETE on inquiry_framing_configs must be revoked from authenticated';

  v_err := FALSE;
  BEGIN
    UPDATE public.inquiry_framing_configs SET estimated_total_paise = 0 WHERE inquiry_id = v_inq_id;
  EXCEPTION WHEN insufficient_privilege THEN v_err := TRUE;
  END;
  ASSERT v_err, 'CRM-20 FAILED: UPDATE on inquiry_framing_configs must be rejected';
END
$$;
ROLLBACK;

\echo 'PHASE_44A_INQUIRY_CRM_TESTS_PASSED'
