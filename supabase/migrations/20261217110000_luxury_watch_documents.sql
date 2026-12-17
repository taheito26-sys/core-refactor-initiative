-- Phase 2: private authentication certificates and appraisal documents.
CREATE TABLE IF NOT EXISTS public.watch_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id TEXT NOT NULL,
  watch_id UUID NOT NULL REFERENCES public.watch_items(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('authentication_certificate', 'appraisal')),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  issuer TEXT,
  issued_on DATE,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_watch_documents_watch
  ON public.watch_documents (merchant_id, watch_id, document_type, created_at DESC);

ALTER TABLE public.watch_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Merchants can view watch documents" ON public.watch_documents;
CREATE POLICY "Merchants can view watch documents"
  ON public.watch_documents FOR SELECT TO authenticated
  USING (merchant_id = public.current_merchant_id());

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'watch-documents', 'watch-documents', false, 10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Users upload own watch documents" ON storage.objects;
CREATE POLICY "Users upload own watch documents"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'watch-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
DROP POLICY IF EXISTS "Users view own watch documents" ON storage.objects;
CREATE POLICY "Users view own watch documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'watch-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
DROP POLICY IF EXISTS "Users delete own watch documents" ON storage.objects;
CREATE POLICY "Users delete own watch documents"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'watch-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE OR REPLACE FUNCTION public.create_watch_document(
  p_watch_id UUID,
  p_document_type TEXT,
  p_title TEXT,
  p_issuer TEXT,
  p_issued_on DATE,
  p_file_path TEXT,
  p_file_name TEXT,
  p_mime_type TEXT,
  p_size_bytes INTEGER,
  p_notes TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _merchant TEXT := public.current_merchant_id(); _id UUID;
BEGIN
  IF _merchant IS NULL THEN RAISE EXCEPTION 'merchant profile required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.watch_items WHERE id = p_watch_id AND merchant_id = _merchant
  ) THEN RAISE EXCEPTION 'watch not found'; END IF;
  IF p_document_type NOT IN ('authentication_certificate', 'appraisal') THEN RAISE EXCEPTION 'invalid document type'; END IF;
  IF p_file_path IS NULL OR split_part(p_file_path, '/', 1) <> auth.uid()::text THEN RAISE EXCEPTION 'invalid document path'; END IF;
  IF p_size_bytes <= 0 OR p_size_bytes > 10485760 THEN RAISE EXCEPTION 'document exceeds 10 MB'; END IF;
  INSERT INTO public.watch_documents
    (merchant_id, watch_id, document_type, title, issuer, issued_on, file_path,
     file_name, mime_type, size_bytes, notes, created_by)
  VALUES
    (_merchant, p_watch_id, p_document_type, trim(p_title), NULLIF(trim(p_issuer), ''),
     p_issued_on, p_file_path, p_file_name, p_mime_type, p_size_bytes, p_notes, auth.uid())
  RETURNING id INTO _id;
  RETURN _id;
END $$;

GRANT EXECUTE ON FUNCTION public.create_watch_document(UUID, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, INTEGER, TEXT) TO authenticated;
