import { useEffect, useState } from 'react';
import { FileText, Watch } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { createWatchDocumentDownloadUrl, listSharedWatchDocuments, type SharedWatchDocument } from '@/features/watches/watch-inventory';

export default function CustomerWatchesPage() {
  const { toast } = useToast();
  const [documents, setDocuments] = useState<SharedWatchDocument[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => { void (async () => { try { setDocuments(await listSharedWatchDocuments()); } catch (cause) { toast({ title: 'Could not load shared documents', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' }); } finally { setLoading(false); } })(); }, [toast]);
  const open = async (document: SharedWatchDocument) => { try { window.open(await createWatchDocumentDownloadUrl(document.file_path), '_blank', 'noopener,noreferrer'); } catch (cause) { toast({ title: 'Could not open document', description: cause instanceof Error ? cause.message : 'Please try again', variant: 'destructive' }); } };
  return <div className="space-y-5"><div><p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Luxury watches</p><h1 className="text-2xl font-black tracking-tight">Certificates & appraisals</h1><p className="text-sm text-muted-foreground">Private documents shared with you by your merchants.</p></div><Card><CardHeader><CardTitle className="flex items-center gap-2"><Watch className="h-4 w-4 text-primary" />Shared documents</CardTitle></CardHeader><CardContent>{loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading documents…</p> : documents.length === 0 ? <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No certificates or appraisals have been shared with you yet.</div> : <div className="space-y-3">{documents.map(document => <div key={document.id} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="font-semibold">{document.brand} {document.model}</div><div className="text-sm text-muted-foreground">{document.reference || 'No reference'} · {document.document_type === 'appraisal' ? 'Appraisal' : 'Authentication certificate'}</div><div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3 w-3" />{document.title}{document.issuer ? ` · ${document.issuer}` : ''}</div></div><Button variant="outline" onClick={() => void open(document)}>Open document</Button></div>)}</div>}</CardContent></Card></div>;
}
