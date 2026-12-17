import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, FileText, MapPin, Plus, RefreshCw, Watch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import {
  createWatchItem,
  createWatchLocation,
  listWatchInventory,
  transferWatchCustody,
  createWatchDocumentDownloadUrl,
  grantWatchDocumentShare,
  listWatchShareRecipients,
  revokeWatchDocumentShare,
  uploadWatchDocument,
  type WatchItem,
  type WatchLocation,
  type WatchCustodyEvent,
  type WatchDocument,
  type WatchDocumentShare,
  type WatchShareRecipient,
} from './watch-inventory';

const today = new Date().toISOString().slice(0, 10);

function WatchDocumentSharing({ document, shares, recipients, onUpdated }: { document: WatchDocument; shares: WatchDocumentShare[]; recipients: WatchShareRecipient[]; onUpdated: () => Promise<void> }) {
  const { toast } = useToast();
  const [recipient, setRecipient] = useState('');
  const activeShares = shares.filter(share => share.document_id === document.id && !share.revoked_at);
  const share = async () => {
    if (!recipient) return;
    try { await grantWatchDocumentShare(document.id, recipient); setRecipient(''); await onUpdated(); toast({ title: 'Document shared' }); }
    catch (cause) { toast({ title: 'Could not share document', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' }); }
  };
  const revoke = async (id: string) => {
    try { await revokeWatchDocumentShare(id); await onUpdated(); toast({ title: 'Access revoked' }); }
    catch (cause) { toast({ title: 'Could not revoke access', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' }); }
  };
  return <div className="mt-2 border-t pt-2"><div className="flex flex-col gap-2 sm:flex-row"><Select value={recipient} onValueChange={setRecipient}><SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Share with associated customer" /></SelectTrigger><SelectContent>{recipients.map(customer => <SelectItem key={customer.customer_user_id} value={customer.customer_user_id}>{customer.display_name}{customer.country ? ` · ${customer.country}` : ''}</SelectItem>)}</SelectContent></Select><Button type="button" variant="outline" className="h-8" disabled={!recipient} onClick={() => void share()}>Share</Button></div>{activeShares.length > 0 && <div className="mt-2 space-y-1 text-xs text-muted-foreground">{activeShares.map(item => <div key={item.id} className="flex items-center justify-between"><span>Shared with {recipients.find(customer => customer.customer_user_id === item.customer_user_id)?.display_name || 'customer'}</span><button type="button" className="text-destructive" onClick={() => void revoke(item.id)}>Revoke</button></div>)}</div>}</div>;
}

function WatchDocuments({ watchId, documents, onUploaded }: { watchId: string; documents: WatchDocument[]; onUploaded: () => Promise<void> }) {
  const { toast } = useToast();
  const [type, setType] = useState<WatchDocument['document_type']>('authentication_certificate');
  const [title, setTitle] = useState('');
  const [issuer, setIssuer] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const upload = async () => {
    if (!file || !title.trim()) return;
    setUploading(true);
    try {
      await uploadWatchDocument({ watchId, documentType: type, title, issuer, issuedOn, file, notes });
      setTitle(''); setIssuer(''); setIssuedOn(''); setNotes(''); setFile(null);
      toast({ title: 'Document uploaded', description: 'The private watch document was saved.' });
      await onUploaded();
    } catch (cause) {
      toast({ title: 'Could not upload document', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' });
    } finally { setUploading(false); }
  };
  const openDocument = async (document: WatchDocument) => {
    try { window.open(await createWatchDocumentDownloadUrl(document.file_path), '_blank', 'noopener,noreferrer'); }
    catch (cause) { toast({ title: 'Could not open document', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' }); }
  };
  return <div className="mt-3 border-t pt-3"><div className="mb-2 flex items-center gap-2 text-xs font-semibold"><FileText className="h-3.5 w-3.5 text-primary" />Authentication & appraisal documents ({documents.length})</div><div className="grid gap-2 rounded-lg bg-muted/30 p-3 sm:grid-cols-2"><Select value={type} onValueChange={value => setType(value as WatchDocument['document_type'])}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="authentication_certificate">Authentication certificate</SelectItem><SelectItem value="appraisal">Appraisal</SelectItem></SelectContent></Select><Input value={title} onChange={event => setTitle(event.target.value)} placeholder="Document title" /><Input value={issuer} onChange={event => setIssuer(event.target.value)} placeholder="Issuer / appraiser" /><Input type="date" value={issuedOn} onChange={event => setIssuedOn(event.target.value)} /><Input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={event => setFile(event.target.files?.[0] || null)} /><Input value={notes} onChange={event => setNotes(event.target.value)} placeholder="Notes (optional)" /><Button type="button" variant="secondary" disabled={uploading || !file || !title.trim()} onClick={() => void upload()}><Plus className="mr-2 h-4 w-4" />{uploading ? 'Uploading…' : 'Upload document'}</Button></div>{documents.length > 0 && <div className="mt-2 space-y-1">{documents.map(document => <button type="button" key={document.id} onClick={() => void openDocument(document)} className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs hover:bg-muted"><span><span className="font-semibold">{document.title}</span><span className="ml-2 text-muted-foreground">{document.document_type === 'appraisal' ? 'Appraisal' : 'Authentication'}{document.issuer ? ` · ${document.issuer}` : ''}</span></span><span className="text-primary">Open</span></button>)}</div>}</div>;
}

export default function WatchInventoryPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<WatchItem[]>([]);
  const [locations, setLocations] = useState<WatchLocation[]>([]);
  const [events, setEvents] = useState<WatchCustodyEvent[]>([]);
  const [documents, setDocuments] = useState<WatchDocument[]>([]);
  const [shares, setShares] = useState<WatchDocumentShare[]>([]);
  const [recipients, setRecipients] = useState<WatchShareRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchForm, setWatchForm] = useState({ brand: '', model: '', reference: '', serialNumber: '', category: 'pre_owned' as 'new' | 'pre_owned' | 'mint', condition: 'unknown', acquisitionDate: today, locationId: '', provenanceSource: '', provenanceNotes: '', notes: '' });
  const [locationForm, setLocationForm] = useState({ name: '', city: '', country: '', locationType: 'store' });
  const [transferLocation, setTransferLocation] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [result, shareRecipients] = await Promise.all([listWatchInventory(), listWatchShareRecipients()]);
      setItems(result.items);
      setLocations(result.locations);
      setEvents(result.events);
      setDocuments(result.documents);
      setShares(result.shares);
      setRecipients(shareRecipients);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load watch inventory');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const locationById = useMemo(() => new Map(locations.map(location => [location.id, location])), [locations]);

  const submitLocation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!locationForm.name.trim() || !locationForm.city.trim()) return;
    setSaving(true);
    try {
      await createWatchLocation(locationForm);
      setLocationForm({ name: '', city: '', country: '', locationType: 'store' });
      toast({ title: 'Location added', description: 'It is now available for watch custody.' });
      await load();
    } catch (cause) {
      toast({ title: 'Could not add location', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const submitWatch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!watchForm.brand.trim() || !watchForm.model.trim()) return;
    setSaving(true);
    try {
      await createWatchItem(watchForm);
      setWatchForm({ brand: '', model: '', reference: '', serialNumber: '', category: 'pre_owned', condition: 'unknown', acquisitionDate: today, locationId: '', provenanceSource: '', provenanceNotes: '', notes: '' });
      toast({ title: 'Watch registered', description: 'The item and its initial custody event were saved.' });
      await load();
    } catch (cause) {
      toast({ title: 'Could not register watch', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const moveWatch = async (item: WatchItem) => {
    const locationId = transferLocation[item.id];
    if (!locationId) return;
    setSaving(true);
    try {
      await transferWatchCustody(item.id, locationId);
      setTransferLocation(current => ({ ...current, [item.id]: '' }));
      toast({ title: 'Custody updated', description: `${item.brand} ${item.model} was moved.` });
      await load();
    } catch (cause) {
      toast({ title: 'Could not update custody', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <main className="min-h-full bg-muted/20 p-4 md:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Luxury Watches</p>
            <h1 className="text-2xl font-black tracking-tight">Inventory & custody</h1>
            <p className="text-sm text-muted-foreground">Register individual watches and keep every location movement auditable.</p>
          </div>
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>
        </header>

        {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}

        <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Watch className="h-4 w-4 text-primary" />Register watch</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitWatch} className="grid gap-4 sm:grid-cols-2">
                <div><Label htmlFor="watch-brand">Brand</Label><Input id="watch-brand" value={watchForm.brand} onChange={e => setWatchForm({ ...watchForm, brand: e.target.value })} placeholder="Rolex" required /></div>
                <div><Label htmlFor="watch-model">Model</Label><Input id="watch-model" value={watchForm.model} onChange={e => setWatchForm({ ...watchForm, model: e.target.value })} placeholder="Daytona" required /></div>
                <div><Label htmlFor="watch-reference">Reference</Label><Input id="watch-reference" value={watchForm.reference} onChange={e => setWatchForm({ ...watchForm, reference: e.target.value })} placeholder="126500LN" /></div>
                <div><Label htmlFor="watch-serial">Serial number</Label><Input id="watch-serial" value={watchForm.serialNumber} onChange={e => setWatchForm({ ...watchForm, serialNumber: e.target.value })} /></div>
                <div><Label>Category</Label><Select value={watchForm.category} onValueChange={category => setWatchForm({ ...watchForm, category: category as 'new' | 'pre_owned' | 'mint' })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{['new', 'pre_owned', 'mint'].map(value => <SelectItem key={value} value={value}>{value === 'pre_owned' ? 'Pre-owned' : value[0].toUpperCase() + value.slice(1)}</SelectItem>)}</SelectContent></Select></div>
                <div><Label>Condition</Label><Select value={watchForm.condition} onValueChange={condition => setWatchForm({ ...watchForm, condition })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{['new', 'excellent', 'very_good', 'good', 'fair', 'unknown'].map(value => <SelectItem key={value} value={value}>{value.replace('_', ' ')}</SelectItem>)}</SelectContent></Select></div>
                <div><Label htmlFor="watch-date">Acquisition date</Label><Input id="watch-date" type="date" value={watchForm.acquisitionDate} onChange={e => setWatchForm({ ...watchForm, acquisitionDate: e.target.value })} required /></div>
                <div className="sm:col-span-2"><Label>Initial location</Label><Select value={watchForm.locationId} onValueChange={locationId => setWatchForm({ ...watchForm, locationId })}><SelectTrigger><SelectValue placeholder="Select custody location" /></SelectTrigger><SelectContent>{locations.map(location => <SelectItem key={location.id} value={location.id}>{location.name} · {location.city}</SelectItem>)}</SelectContent></Select></div>
                <div><Label htmlFor="watch-provenance-source">Provenance source</Label><Input id="watch-provenance-source" value={watchForm.provenanceSource} onChange={e => setWatchForm({ ...watchForm, provenanceSource: e.target.value })} placeholder="Authorised dealer, auction, client" /></div>
                <div><Label htmlFor="watch-provenance-notes">Provenance notes</Label><Input id="watch-provenance-notes" value={watchForm.provenanceNotes} onChange={e => setWatchForm({ ...watchForm, provenanceNotes: e.target.value })} placeholder="Box, papers, service history" /></div>
                <div className="sm:col-span-2"><Label htmlFor="watch-notes">Notes</Label><Textarea id="watch-notes" value={watchForm.notes} onChange={e => setWatchForm({ ...watchForm, notes: e.target.value })} placeholder="Condition or provenance notes" /></div>
                <Button type="submit" disabled={saving}><Plus className="mr-2 h-4 w-4" />Save watch</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="h-4 w-4 text-primary" />Custody locations</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submitLocation} className="grid gap-4 sm:grid-cols-2">
                <div><Label htmlFor="location-name">Name</Label><Input id="location-name" value={locationForm.name} onChange={e => setLocationForm({ ...locationForm, name: e.target.value })} placeholder="Dubai showroom" required /></div>
                <div><Label htmlFor="location-city">City</Label><Input id="location-city" value={locationForm.city} onChange={e => setLocationForm({ ...locationForm, city: e.target.value })} placeholder="Dubai" required /></div>
                <div><Label htmlFor="location-country">Country</Label><Input id="location-country" value={locationForm.country} onChange={e => setLocationForm({ ...locationForm, country: e.target.value })} placeholder="UAE" /></div>
                <div><Label>Type</Label><Select value={locationForm.locationType} onValueChange={locationType => setLocationForm({ ...locationForm, locationType })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{['store', 'vault', 'supplier', 'courier', 'customer', 'other'].map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>
                <Button type="submit" disabled={saving}><Plus className="mr-2 h-4 w-4" />Add location</Button>
              </form>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">{locations.map(location => <div key={location.id} className="rounded-lg border bg-background p-3"><div className="font-semibold">{location.name}</div><div className="text-xs text-muted-foreground">{location.city}{location.country ? `, ${location.country}` : ''} · {location.location_type}</div></div>)}</div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader><CardTitle>Current inventory <span className="text-sm font-normal text-muted-foreground">{items.length} item{items.length === 1 ? '' : 's'}</span></CardTitle></CardHeader>
          <CardContent>{loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading inventory…</p> : items.length === 0 ? <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No watches registered yet. Add a watch above to create its first custody record.</div> : <div className="grid gap-3">{items.map(item => { const location = item.current_location_id ? locationById.get(item.current_location_id) : null; const history = events.filter(event => event.watch_id === item.id); const itemDocuments = documents.filter(document => document.watch_id === item.id); return <div key={item.id} className="rounded-xl border bg-background p-4"><div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div><div className="font-bold">{item.brand} {item.model}</div><div className="text-xs text-muted-foreground">{item.category === 'pre_owned' ? 'Pre-owned' : item.category[0].toUpperCase() + item.category.slice(1)} · {item.reference || 'No reference'}{item.serial_number ? ` · S/N ${item.serial_number}` : ''} · {item.condition.replace('_', ' ')}</div><div className="mt-1 text-xs text-muted-foreground">Provenance: {item.provenance_source || 'Not recorded'}{item.provenance_notes ? ` · ${item.provenance_notes}` : ''}</div><div className="mt-1 flex items-center gap-1 text-xs"><MapPin className="h-3 w-3 text-primary" />{location ? `${location.name} · ${location.city}` : 'No custody location'}</div></div><div className="flex flex-col gap-2 sm:flex-row"><Select value={transferLocation[item.id] || ''} onValueChange={value => setTransferLocation(current => ({ ...current, [item.id]: value }))}><SelectTrigger className="w-full sm:w-[220px]"><SelectValue placeholder="Move to location" /></SelectTrigger><SelectContent>{locations.filter(candidate => candidate.id !== item.current_location_id).map(candidate => <SelectItem key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.city}</SelectItem>)}</SelectContent></Select><Button variant="outline" disabled={saving || !transferLocation[item.id]} onClick={() => void moveWatch(item)}><ArrowRightLeft className="mr-2 h-4 w-4" />Move</Button></div></div><details className="mt-3 border-t pt-3"><summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Custody history ({history.length})</summary><div className="mt-2 space-y-2">{history.map(event => <div key={event.id} className="flex items-start justify-between gap-4 text-xs"><div><span className="font-semibold capitalize">{event.event_type}</span>{event.to_location_id ? ` · ${locationById.get(event.to_location_id)?.name || 'Location'}` : ''}{event.note ? ` · ${event.note}` : ''}</div><time className="shrink-0 text-muted-foreground">{new Date(event.occurred_at).toLocaleString()}</time></div>)}</div></details><WatchDocuments watchId={item.id} documents={itemDocuments} onUploaded={load} /><div className="mt-2 space-y-2">{itemDocuments.map(document => <WatchDocumentSharing key={document.id} document={document} shares={shares} recipients={recipients} onUpdated={load} />)}</div></div>; })}</div>}</CardContent>
        </Card>
      </div>
    </main>
  );
}
