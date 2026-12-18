import { supabase } from '@/integrations/supabase/client';

export type WatchLocation = {
  id: string;
  name: string;
  city: string;
  country: string | null;
  location_type: string;
  active: boolean;
};

export type WatchItem = {
  id: string;
  brand: string;
  model: string;
  reference: string | null;
  photo_url?: string | null;
  serial_number: string | null;
  category: 'new' | 'pre_owned' | 'mint';
  condition: string;
  status: string;
  acquisition_date: string;
  current_location_id: string | null;
  notes: string | null;
  provenance_source: string | null;
  provenance_notes: string | null;
  created_at: string;
};

export type WatchCustodyEvent = {
  id: string;
  watch_id: string;
  from_location_id: string | null;
  to_location_id: string | null;
  event_type: string;
  occurred_at: string;
  note: string | null;
};
export type WatchDocument = {
  id: string;
  watch_id: string;
  document_type: 'authentication_certificate' | 'appraisal';
  title: string;
  issuer: string | null;
  issued_on: string | null;
  file_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  notes: string | null;
  created_at: string;
};
export type WatchDocumentShare = {
  id: string;
  document_id: string;
  customer_user_id: string;
  created_at: string;
  revoked_at: string | null;
};
export type WatchShareRecipient = { customer_user_id: string; display_name: string; country: string | null };
export type SharedWatchDocument = Omit<WatchDocument, 'created_at'> & {
  brand: string;
  model: string;
  reference: string | null;
  shared_at: string;
};

// The generated Supabase types are refreshed from the hosted schema separately.
// Keep this boundary local until that generated file includes the watch tables.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export async function listWatchInventory(merchantId: string): Promise<{ items: WatchItem[]; locations: WatchLocation[]; events: WatchCustodyEvent[]; documents: WatchDocument[]; shares: WatchDocumentShare[] }> {
  const [items, locations, events, documents, shares] = await Promise.all([
    db.from('watch_items').select('*').eq('merchant_id', merchantId).order('created_at', { ascending: false }),
    db.from('watch_locations').select('*').eq('merchant_id', merchantId).eq('active', true).order('city').order('name'),
    db.from('watch_custody_events').select('*').eq('merchant_id', merchantId).order('occurred_at', { ascending: false }),
    db.from('watch_documents').select('*').eq('merchant_id', merchantId).order('created_at', { ascending: false }),
    db.from('watch_document_shares').select('*').eq('merchant_id', merchantId).order('created_at', { ascending: false }),
  ]);
  if (items.error) throw items.error;
  if (locations.error) throw locations.error;
  if (events.error) throw events.error;
  if (documents.error) throw documents.error;
  if (shares.error) throw shares.error;
  return { items: items.data ?? [], locations: locations.data ?? [], events: events.data ?? [], documents: documents.data ?? [], shares: shares.data ?? [] };
}

export async function listWatchShareRecipients(): Promise<WatchShareRecipient[]> {
  const { data, error } = await db.rpc('list_watch_share_recipients');
  if (error) throw error;
  return data ?? [];
}
export async function grantWatchDocumentShare(documentId: string, customerUserId: string) {
  const { error } = await db.rpc('grant_watch_document_share', { p_document_id: documentId, p_customer_user_id: customerUserId });
  if (error) throw error;
}
export async function revokeWatchDocumentShare(shareId: string) {
  const { error } = await db.rpc('revoke_watch_document_share', { p_share_id: shareId });
  if (error) throw error;
}
export async function listSharedWatchDocuments(): Promise<SharedWatchDocument[]> {
  const { data, error } = await db.rpc('list_shared_watch_documents');
  if (error) throw error;
  return data ?? [];
}

const allowedDocumentTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const maxDocumentBytes = 10 * 1024 * 1024;

export async function uploadWatchDocument(input: {
  watchId: string;
  documentType: WatchDocument['document_type'];
  title: string;
  issuer?: string;
  issuedOn?: string;
  file: File;
  notes?: string;
  photoUrl?: string;
}) {
  if (!allowedDocumentTypes.includes(input.file.type)) throw new Error('Use a PDF, JPG, PNG, or WebP file.');
  if (input.file.size <= 0 || input.file.size > maxDocumentBytes) throw new Error('The document must be smaller than 10 MB.');
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw userError || new Error('You must be signed in.');
  const safeName = input.file.name.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-120) || 'document';
  const path = `${userData.user.id}/${input.watchId}/${crypto.randomUUID()}-${safeName}`;
  const upload = await supabase.storage.from('watch-documents').upload(path, input.file, { contentType: input.file.type, upsert: false });
  if (upload.error) throw upload.error;
  const { error } = await db.rpc('create_watch_document', {
    p_watch_id: input.watchId,
    p_document_type: input.documentType,
    p_title: input.title,
    p_issuer: input.issuer || null,
    p_issued_on: input.issuedOn || null,
    p_file_path: path,
    p_file_name: input.file.name,
    p_mime_type: input.file.type,
    p_size_bytes: input.file.size,
    p_notes: input.notes || null,
    p_photo_url: input.photoUrl || null,
  });
  if (error) {
    await supabase.storage.from('watch-documents').remove([path]);
    throw error;
  }
}

export async function createWatchDocumentDownloadUrl(path: string) {
  const { data, error } = await supabase.storage.from('watch-documents').createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw error || new Error('Could not create document link.');
  return data.signedUrl;
}

export async function createWatchLocation(input: {
  name: string;
  city: string;
  country?: string;
  locationType?: string;
}) {
  const { error } = await db.rpc('create_watch_location', {
    p_name: input.name,
    p_city: input.city,
    p_country: input.country || null,
    p_location_type: input.locationType || 'other',
  });
  if (error) throw error;
}

export async function createWatchItem(input: {
  brand: string;
  model: string;
  reference?: string;
  serialNumber?: string;
  category: 'new' | 'pre_owned' | 'mint';
  condition: string;
  acquisitionDate: string;
  locationId?: string;
  provenanceSource?: string;
  provenanceNotes?: string;
  notes?: string;
}) {
  const { error } = await db.rpc('create_watch_item', {
    p_brand: input.brand,
    p_model: input.model,
    p_reference: input.reference || null,
    p_serial_number: input.serialNumber || null,
    p_category: input.category,
    p_condition: input.condition,
    p_acquisition_date: input.acquisitionDate,
    p_location_id: input.locationId || null,
    p_provenance_source: input.provenanceSource || null,
    p_provenance_notes: input.provenanceNotes || null,
    p_notes: input.notes || null,
  });
  if (error) throw error;
}

export async function transferWatchCustody(watchId: string, locationId: string, note?: string) {
  const { error } = await db.rpc('transfer_watch_custody', {
    p_watch_id: watchId,
    p_to_location_id: locationId,
    p_note: note || null,
  });
  if (error) throw error;
}
