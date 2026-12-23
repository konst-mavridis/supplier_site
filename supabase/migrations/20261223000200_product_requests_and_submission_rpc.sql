-- Migration 002: Guest Product Requests & Rate-Limited Submission RPC
-- Target: Supabase PostgreSQL 17 (project kxbkjnlcpuriepympnhz)

CREATE TABLE IF NOT EXISTS public.product_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  requester_name text NOT NULL CHECK (char_length(trim(requester_name)) BETWEEN 2 AND 100),
  contact_method text NOT NULL CHECK (contact_method = ANY (ARRAY['email'::text, 'discord'::text, 'telegram'::text, 'whatsapp'::text])),
  contact_value text NOT NULL CHECK (char_length(trim(contact_value)) BETWEEN 3 AND 160),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  status text NOT NULL DEFAULT 'pending'::text CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'rejected'::text])),
  admin_notes text CHECK (admin_notes IS NULL OR char_length(admin_notes) <= 2000),
  ip_hash text NOT NULL CHECK (char_length(ip_hash) >= 16),
  user_agent_hash text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.product_requests ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS product_requests_updated_at ON public.product_requests;
CREATE TRIGGER product_requests_updated_at
  BEFORE UPDATE ON public.product_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_product_requests_status_created
  ON public.product_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_requests_product_id
  ON public.product_requests (product_id);

CREATE INDEX IF NOT EXISTS idx_product_requests_reviewed_by
  ON public.product_requests (reviewed_by);

CREATE INDEX IF NOT EXISTS idx_product_requests_ip_rate
  ON public.product_requests (ip_hash, created_at DESC);

-- Admin-only direct table access; guests submit exclusively via submit_product_request RPC
DROP POLICY IF EXISTS "Admins manage product requests" ON public.product_requests;
CREATE POLICY "Admins manage product requests"
  ON public.product_requests FOR ALL TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_requests TO authenticated, service_role;
REVOKE ALL ON public.product_requests FROM anon;

CREATE OR REPLACE FUNCTION public.submit_product_request(
  p_product_id uuid,
  p_requester_name text,
  p_contact_method text,
  p_contact_value text,
  p_note text,
  p_ip_hash text,
  p_user_agent_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_name text := trim(COALESCE(p_requester_name, ''));
  v_method text := lower(trim(COALESCE(p_contact_method, '')));
  v_contact text := trim(COALESCE(p_contact_value, ''));
  v_note text := NULLIF(trim(COALESCE(p_note, '')), '');
  v_ip_hash text := trim(COALESCE(p_ip_hash, ''));
  v_recent_count integer := 0;
  v_dup_exists boolean := false;
  v_request_id uuid;
BEGIN
  IF p_product_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_product');
  END IF;

  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_name');
  END IF;

  IF v_method NOT IN ('email', 'discord', 'telegram', 'whatsapp') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_contact_method');
  END IF;

  IF char_length(v_contact) < 3 OR char_length(v_contact) > 160 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_contact_value');
  END IF;

  IF v_method = 'email' AND v_contact !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;

  IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'note_too_long');
  END IF;

  IF char_length(v_ip_hash) < 16 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_client_fingerprint');
  END IF;

  -- Ensure product exists and is publicly published
  IF NOT EXISTS (
    SELECT 1 FROM public.products
    WHERE id = p_product_id AND status = 'published'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'product_not_found');
  END IF;

  -- Sliding-window IP rate limit: max 5 requests per 15 minutes
  SELECT COUNT(*)::integer
  INTO v_recent_count
  FROM public.product_requests
  WHERE ip_hash = v_ip_hash
    AND created_at >= now() - interval '15 minutes';

  IF v_recent_count >= 5 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  -- Duplicate protection: max 1 active request for the same product + IP within 60 minutes
  SELECT EXISTS (
    SELECT 1
    FROM public.product_requests
    WHERE ip_hash = v_ip_hash
      AND product_id = p_product_id
      AND status IN ('pending', 'processing')
      AND created_at >= now() - interval '60 minutes'
  )
  INTO v_dup_exists;

  IF v_dup_exists THEN
    RETURN jsonb_build_object('ok', false, 'code', 'duplicate_request');
  END IF;

  INSERT INTO public.product_requests (
    product_id,
    requester_name,
    contact_method,
    contact_value,
    note,
    ip_hash,
    user_agent_hash
  )
  VALUES (
    p_product_id,
    v_name,
    v_method,
    v_contact,
    v_note,
    v_ip_hash,
    NULLIF(trim(COALESCE(p_user_agent_hash, '')), '')
  )
  RETURNING id INTO v_request_id;

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'created',
    'request_id', v_request_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_product_request(uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_product_request(uuid, text, text, text, text, text, text) TO anon, authenticated, service_role;
