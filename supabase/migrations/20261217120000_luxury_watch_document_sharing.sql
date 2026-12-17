-- Phase 3: customer-facing sharing for watch certificates and appraisals.
CREATE TABLE IF NOT EXISTS public.watch_document_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id TEXT NOT NULL,
  document_id UUID NOT NULL REFERENCES public.watch_documents(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_watch_document_active_share
  ON public.watch_document_shares (document_id, customer_user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_watch_document_shares_customer
  ON public.watch_document_shares (customer_user_id, revoked_at, created_at DESC);

ALTER TABLE public.watch_document_shares ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Merchants view watch shares" ON public.watch_document_shares;
CREATE POLICY "Merchants view watch shares"
  ON public.watch_document_shares FOR SELECT TO authenticated
  USING (merchant_id = public.current_merchant_id());
DROP POLICY IF EXISTS "Customers view active watch shares" ON public.watch_document_shares;
CREATE POLICY "Customers view active watch shares"
  ON public.watch_document_shares FOR SELECT TO authenticated
  USING (customer_user_id = auth.uid() AND revoked_at IS NULL);

DROP POLICY IF EXISTS "Customers view shared watch documents" ON public.watch_documents;
CREATE POLICY "Customers view shared watch documents"
  ON public.watch_documents FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.watch_document_shares s
    WHERE s.document_id = watch_documents.id
      AND s.customer_user_id = auth.uid()
      AND s.revoked_at IS NULL
  ));

DROP POLICY IF EXISTS "Customers view shared watch document files" ON storage.objects;
CREATE POLICY "Customers view shared watch document files"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'watch-documents'
    AND EXISTS (
      SELECT 1 FROM public.watch_documents d
      JOIN public.watch_document_shares s ON s.document_id = d.id
      WHERE d.file_path = name AND s.customer_user_id = auth.uid() AND s.revoked_at IS NULL
    )
  );

CREATE OR REPLACE FUNCTION public.list_watch_share_recipients()
RETURNS TABLE (customer_user_id UUID, display_name TEXT, country TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT cp.user_id, cp.display_name, cp.region AS country
  FROM public.customer_profiles cp
  WHERE EXISTS (
    SELECT 1 FROM public.customer_orders o
    WHERE o.customer_user_id = cp.user_id AND o.merchant_id = public.current_merchant_id()
  )
  ORDER BY cp.display_name
$$;

CREATE OR REPLACE FUNCTION public.grant_watch_document_share(
  p_document_id UUID, p_customer_user_id UUID
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.current_merchant_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.watch_documents WHERE id = p_document_id AND merchant_id = _merchant) THEN RAISE EXCEPTION 'document not found'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.customer_orders
    WHERE customer_user_id = p_customer_user_id AND merchant_id = _merchant
  ) THEN RAISE EXCEPTION 'customer is not associated with this merchant'; END IF;
  INSERT INTO public.watch_document_shares (merchant_id, document_id, customer_user_id, granted_by, revoked_at)
  VALUES (_merchant, p_document_id, p_customer_user_id, auth.uid(), NULL)
  ON CONFLICT (document_id, customer_user_id) WHERE revoked_at IS NULL
  DO UPDATE SET revoked_at = NULL, granted_by = auth.uid(), created_at = now()
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_watch_document_share(p_share_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.watch_document_shares
  SET revoked_at = now()
  WHERE id = p_share_id AND merchant_id = public.current_merchant_id() AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'active share not found'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.list_shared_watch_documents()
RETURNS TABLE (
  id UUID, watch_id UUID, brand TEXT, model TEXT, reference TEXT,
  document_type TEXT, title TEXT, issuer TEXT, issued_on DATE,
  file_path TEXT, file_name TEXT, mime_type TEXT, size_bytes INTEGER,
  notes TEXT, shared_at TIMESTAMPTZ
) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id, d.watch_id, w.brand, w.model, w.reference, d.document_type,
         d.title, d.issuer, d.issued_on, d.file_path, d.file_name, d.mime_type,
         d.size_bytes, d.notes, s.created_at
  FROM public.watch_documents d
  JOIN public.watch_items w ON w.id = d.watch_id
  JOIN public.watch_document_shares s ON s.document_id = d.id
  WHERE s.customer_user_id = auth.uid() AND s.revoked_at IS NULL
  ORDER BY s.created_at DESC
$$;

GRANT EXECUTE ON FUNCTION public.list_watch_share_recipients() TO authenticated;
GRANT EXECUTE ON FUNCTION public.grant_watch_document_share(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_watch_document_share(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_shared_watch_documents() TO authenticated;
