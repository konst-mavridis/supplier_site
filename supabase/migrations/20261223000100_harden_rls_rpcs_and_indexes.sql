-- Migration 001: Security, RLS Confidentiality, Advisor Fixes, Indexes & Retry-Aware Queue RPCs
-- Target: Supabase PostgreSQL 17 (project kxbkjnlcpuriepympnhz)

-- 1. Revoke unintended PUBLIC/anon EXECUTE on internal SECURITY DEFINER trigger functions (Advisor 0028/0029)
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

-- 2. Extend suppliers, supplier_products, product_images, and sync_runs safely (idempotent)
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS sync_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'suppliers_platform_check'
      AND conrelid = 'public.suppliers'::regclass
  ) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_platform_check
      CHECK (platform = ANY (ARRAY['yupoo'::text, 'findqc'::text]));
  END IF;
END $$;

ALTER TABLE public.supplier_products
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS source_brand text,
  ADD COLUMN IF NOT EXISTS source_category text,
  ADD COLUMN IF NOT EXISTS source_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS source_images jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.product_images
  ADD COLUMN IF NOT EXISTS content_hash text,
  ADD COLUMN IF NOT EXISTS mime_type text,
  ADD COLUMN IF NOT EXISTS byte_size integer,
  ADD COLUMN IF NOT EXISTS width integer,
  ADD COLUMN IF NOT EXISTS height integer;

ALTER TABLE public.sync_runs
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz;

-- Ensure sync_runs updated_at trigger exists
DROP TRIGGER IF EXISTS sync_runs_updated_at ON public.sync_runs;
CREATE TRIGGER sync_runs_updated_at
  BEFORE UPDATE ON public.sync_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. Add missing FK covering indexes (Advisor 0001) and catalog/dedup/queue indexes
CREATE INDEX IF NOT EXISTS idx_matches_product_id
  ON public.supplier_product_matches (product_id);

CREATE INDEX IF NOT EXISTS idx_matches_reviewed_by
  ON public.supplier_product_matches (reviewed_by);

CREATE INDEX IF NOT EXISTS idx_sync_errors_supplier_product_id
  ON public.sync_errors (supplier_product_id);

CREATE INDEX IF NOT EXISTS idx_sync_runs_triggered_by
  ON public.sync_runs (triggered_by);

CREATE INDEX IF NOT EXISTS idx_products_published_catalog
  ON public.products (category, brand, created_at DESC)
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_product_images_product_hash
  ON public.product_images (product_id, content_hash)
  WHERE content_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_runs_one_active_per_supplier
  ON public.sync_runs (supplier_id)
  WHERE status IN ('queued', 'running');

-- 4. Fix P0-1 & P0-2 Confidentiality Leaks + Advisor 0006 (Multiple Permissive Policies)

-- 4a. products: separate anon SELECT, single authenticated SELECT, admin-only write policies
DROP POLICY IF EXISTS "Admins manage products" ON public.products;
DROP POLICY IF EXISTS "Public read published products" ON public.products;
DROP POLICY IF EXISTS "Anon read published products" ON public.products;
DROP POLICY IF EXISTS "Authenticated read published or admin products" ON public.products;
DROP POLICY IF EXISTS "Admins insert products" ON public.products;
DROP POLICY IF EXISTS "Admins update products" ON public.products;
DROP POLICY IF EXISTS "Admins delete products" ON public.products;

CREATE POLICY "Anon read published products"
  ON public.products FOR SELECT TO anon
  USING (status = 'published'::text);

CREATE POLICY "Authenticated read published or admin products"
  ON public.products FOR SELECT TO authenticated
  USING (status = 'published'::text OR (SELECT public.is_admin()));

CREATE POLICY "Admins insert products"
  ON public.products FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update products"
  ON public.products FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete products"
  ON public.products FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- 4b. profiles: single authenticated SELECT policy + admin-only write policies
DROP POLICY IF EXISTS "Admins manage profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Authenticated read own or admin profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins insert profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins update profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins delete profiles" ON public.profiles;

CREATE POLICY "Authenticated read own or admin profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

CREATE POLICY "Admins insert profiles"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update profiles"
  ON public.profiles FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete profiles"
  ON public.profiles FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- 4c. product_images: remove direct public table SELECT (which leaked source_url!); keep admin-only table access
DROP POLICY IF EXISTS "Public read published product images" ON public.product_images;
DROP POLICY IF EXISTS "Admins manage product images" ON public.product_images;

CREATE POLICY "Admins manage product images"
  ON public.product_images FOR ALL TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

-- 4d. supplier_offers: remove broken cross-table public SELECT (which failed under RLS & leaked supplier_product_id); keep admin-only table access
DROP POLICY IF EXISTS "Public read visible published offers" ON public.supplier_offers;
DROP POLICY IF EXISTS "Admins manage supplier offers" ON public.supplier_offers;

CREATE POLICY "Admins manage supplier offers"
  ON public.supplier_offers FOR ALL TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

-- 5. Safe Public Projection RPCs (zero exposure of source_url, supplier_id, base_url, or supplier_product_id)
CREATE OR REPLACE FUNCTION public.get_public_product_images(p_product_ids uuid[])
RETURNS TABLE (
  id uuid,
  product_id uuid,
  storage_bucket text,
  storage_path text,
  alt_text text,
  sort_order integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    pi.id,
    pi.product_id,
    pi.storage_bucket,
    pi.storage_path,
    pi.alt_text,
    pi.sort_order
  FROM public.product_images pi
  JOIN public.products p ON p.id = pi.product_id
  WHERE pi.product_id = ANY(COALESCE(p_product_ids, ARRAY[]::uuid[]))
    AND p.status = 'published'
    AND pi.is_public = true
    AND pi.license_status = 'approved'
  ORDER BY pi.product_id, pi.sort_order ASC, pi.created_at ASC;
$$;

REVOKE ALL ON FUNCTION public.get_public_product_images(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_images(uuid[]) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_product_offer_summaries(p_product_ids uuid[])
RETURNS TABLE (
  product_id uuid,
  offer_count integer,
  available_count integer,
  min_price numeric,
  max_price numeric,
  currency text,
  availability text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    p.id AS product_id,
    COUNT(so.id)::integer AS offer_count,
    COUNT(so.id) FILTER (WHERE so.availability = 'available')::integer AS available_count,
    MIN(so.price) FILTER (WHERE so.price IS NOT NULL) AS min_price,
    MAX(so.price) FILTER (WHERE so.price IS NOT NULL) AS max_price,
    COALESCE(
      (ARRAY_AGG(so.currency ORDER BY so.price ASC NULLS LAST))[1],
      'CNY'
    ) AS currency,
    CASE
      WHEN COUNT(so.id) FILTER (WHERE so.availability = 'available') > 0 THEN 'available'
      WHEN COUNT(so.id) FILTER (WHERE so.availability = 'unknown') > 0 THEN 'unknown'
      WHEN COUNT(so.id) > 0 THEN 'unavailable'
      ELSE 'unknown'
    END AS availability
  FROM public.products p
  JOIN public.supplier_products sp
    ON sp.canonical_product_id = p.id
    AND sp.match_status IN ('auto_matched', 'confirmed')
  JOIN public.suppliers s
    ON s.id = sp.supplier_id
    AND s.status = 'active'
  JOIN public.supplier_offers so
    ON so.supplier_product_id = sp.id
    AND so.is_visible = true
  WHERE p.id = ANY(COALESCE(p_product_ids, ARRAY[]::uuid[]))
    AND p.status = 'published'
  GROUP BY p.id;
$$;

REVOKE ALL ON FUNCTION public.get_public_product_offer_summaries(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_offer_summaries(uuid[]) TO anon, authenticated, service_role;

-- 6. Harden Storage Bucket & Disable Anonymous Directory Enumeration
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
WHERE id = 'product-images';

DROP POLICY IF EXISTS "Public read product images" ON storage.objects;
DROP POLICY IF EXISTS "Admins read product images" ON storage.objects;

CREATE POLICY "Admins read product images"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'product-images'::text AND (SELECT public.is_admin()));

-- 7. Upgrade Queue RPCs with Backoff, Retry Support, Supplier last_synced_at Update & Advisory-Locked Stale Recovery
CREATE OR REPLACE FUNCTION public.claim_sync_run(p_worker_id text)
RETURNS SETOF public.sync_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  claimed_run public.sync_runs;
BEGIN
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) = 0 THEN
    RAISE EXCEPTION 'worker_id cannot be empty';
  END IF;

  SELECT *
  INTO claimed_run
  FROM public.sync_runs
  WHERE status = 'queued'
    AND attempts < max_attempts
    AND (next_retry_at IS NULL OR next_retry_at <= now())
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.sync_runs
  SET
    status = 'running',
    worker_id = p_worker_id,
    locked_at = now(),
    heartbeat_at = now(),
    started_at = COALESCE(started_at, now()),
    attempts = attempts + 1,
    next_retry_at = NULL,
    updated_at = now()
  WHERE id = claimed_run.id
  RETURNING * INTO claimed_run;

  RETURN NEXT claimed_run;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_sync_run(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sync_run(text) TO service_role;

DROP FUNCTION IF EXISTS public.finish_sync_run(uuid, text, text, integer, integer, integer, integer, integer, text);

CREATE OR REPLACE FUNCTION public.finish_sync_run(
  p_run_id uuid,
  p_worker_id text,
  p_status text,
  p_total_found integer,
  p_total_imported integer,
  p_total_updated integer,
  p_total_skipped integer,
  p_total_errors integer,
  p_error_summary text DEFAULT NULL::text,
  p_retryable boolean DEFAULT false,
  p_retry_delay_seconds integer DEFAULT 30
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_run public.sync_runs;
  v_should_retry boolean := false;
BEGIN
  IF p_status NOT IN ('succeeded', 'partial', 'failed') THEN
    RAISE EXCEPTION 'Invalid final status';
  END IF;

  SELECT *
  INTO v_run
  FROM public.sync_runs
  WHERE id = p_run_id
    AND worker_id = p_worker_id
    AND status = 'running'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_should_retry := (
    p_status = 'failed'
    AND COALESCE(p_retryable, false) = true
    AND v_run.attempts < v_run.max_attempts
  );

  UPDATE public.sync_runs
  SET
    status = CASE WHEN v_should_retry THEN 'queued' ELSE p_status END,
    total_found = GREATEST(COALESCE(p_total_found, 0), 0),
    total_imported = GREATEST(COALESCE(p_total_imported, 0), 0),
    total_updated = GREATEST(COALESCE(p_total_updated, 0), 0),
    total_skipped = GREATEST(COALESCE(p_total_skipped, 0), 0),
    total_errors = GREATEST(COALESCE(p_total_errors, 0), 0),
    error_summary = p_error_summary,
    finished_at = CASE WHEN v_should_retry THEN NULL ELSE now() END,
    next_retry_at = CASE
      WHEN v_should_retry THEN now() + make_interval(secs => GREATEST(COALESCE(p_retry_delay_seconds, 30), 1))
      ELSE NULL
    END,
    worker_id = NULL,
    locked_at = NULL,
    heartbeat_at = NULL,
    updated_at = now()
  WHERE id = v_run.id;

  IF p_status IN ('succeeded', 'partial') THEN
    UPDATE public.suppliers
    SET last_synced_at = now(), updated_at = now()
    WHERE id = v_run.supplier_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_sync_run(uuid, text, text, integer, integer, integer, integer, integer, text, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_sync_run(uuid, text, text, integer, integer, integer, integer, integer, text, boolean, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.recover_stale_sync_runs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  recovered_count integer := 0;
BEGIN
  -- Prevent overlapping concurrent recovery sweeps across multiple worker processes
  IF NOT pg_try_advisory_xact_lock(948271625) THEN
    RETURN 0;
  END IF;

  WITH stale_runs AS (
    SELECT id
    FROM public.sync_runs
    WHERE status = 'running'
      AND COALESCE(heartbeat_at, locked_at, started_at) < now() - interval '5 minutes'
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.sync_runs AS runs
  SET
    status = CASE
      WHEN runs.attempts >= runs.max_attempts THEN 'failed'
      ELSE 'queued'
    END,
    error_summary = CASE
      WHEN runs.attempts >= runs.max_attempts
        THEN 'Worker heartbeat timeout. Maximum attempts reached.'
      ELSE 'Worker heartbeat timeout. Job returned to queue.'
    END,
    next_retry_at = CASE
      WHEN runs.attempts >= runs.max_attempts THEN NULL
      ELSE now() + interval '15 seconds'
    END,
    worker_id = NULL,
    locked_at = NULL,
    heartbeat_at = NULL,
    finished_at = CASE
      WHEN runs.attempts >= runs.max_attempts THEN now()
      ELSE NULL
    END,
    updated_at = now()
  FROM stale_runs
  WHERE runs.id = stale_runs.id;

  GET DIAGNOSTICS recovered_count = ROW_COUNT;
  RETURN recovered_count;
END;
$$;

REVOKE ALL ON FUNCTION public.recover_stale_sync_runs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recover_stale_sync_runs() TO service_role;
