import { WatchCrm } from './WatchCrm';
import { directoryRpc, type Directory } from './watch-directory';
import { DealSummary, StockTotals, StockFigures, WatchSort } from './WatchInsights';
import { highest, ageDays, costOf, type SortKey } from './watch-insights';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { WatchFunds } from './WatchFunds';
import { useWatchAccess } from './useWatchAccess';
import { WatchPortal, WatchTabs, type WatchPortalProps } from './WatchPortal';
import { useAuth } from '@/features/auth/auth-context';
import { WatchLookup } from './WatchLookup';
import { WatchPhoto } from './WatchPhoto';
import { WatchScanButton } from './WatchScanButton';
import { WatchDashboard } from './WatchDashboard';
import { WatchDemo } from './WatchDemo';
import { demoBase, isDemoPath } from './watch-demo';
import { watchPage } from './watch-dashboard';
import { useQuery } from '@tanstack/react-query';
import { readDeals, qar } from './watch-deals';
import { Users, LayoutDashboard, ShoppingCart, Boxes } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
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

const inventoryArabic: Record<string, string> = {
  'Share with associated customer': 'المشاركة مع عميل مرتبط',
  Documents: 'المستندات',
  Share: 'مشاركة',
  'Choose file': 'اختر ملفاً',
  'Shared with ': 'تمت المشاركة مع',
  Revoke: 'إلغاء الوصول',
  'Authentication & appraisal documents (': 'شهادات الأصالة والتقييم (',
  'Authentication certificate': 'شهادة أصالة',
  Appraisal: 'تقييم',
  'Document title': 'عنوان المستند',
  'Issuer / appraiser': 'الجهة المصدرة أو المقيّم',
  'Notes (optional)': 'ملاحظات اختيارية',
  Open: 'فتح',
  Refresh: 'تحديث',
  'Loading inventory…': 'تحميل المخزون…',
  'Provenance: ': 'المصدر',
  'Move to location': 'النقل إلى موقع',
  Move: 'نقل',
  'Custody history (': 'سجل العهدة (',
  'Register watch': 'تسجيل ساعة',
  Brand: 'العلامة التجارية',
  Model: 'الموديل',
  Reference: 'الرقم المرجعي',
  'Serial number': 'الرقم التسلسلي',
  Category: 'الفئة',
  Condition: 'الحالة',
  'Acquisition date': 'تاريخ الاقتناء',
  'Initial location': 'الموقع الأول',
  'Select custody location': 'اختر موقع العهدة',
  'Provenance source': 'مصدر الساعة',
  'Authorised dealer, auction, client': 'وكيل معتمد، مزاد، عميل',
  'Provenance notes': 'ملاحظات المصدر',
  'Box, papers, service history': 'الصندوق والأوراق وسجل الصيانة',
  Notes: 'ملاحظات',
  'Condition or provenance notes': 'ملاحظات الحالة أو المصدر',
  'Save watch': 'حفظ الساعة',
  'Custody locations': 'مواقع العهدة',
  Name: 'الاسم',
  'Dubai showroom': 'معرض دبي',
  City: 'المدينة',
  Dubai: 'دبي',
  Country: 'البلد',
  UAE: 'الإمارات',
  Type: 'النوع',
  'Add location': 'إضافة موقع',
  'No watches registered yet.': 'لم تُسجّل أي ساعة بعد.',
  'No watches at this location.': 'لا توجد ساعات في هذا الموقع.',
  'No reference': 'بلا مرجع',
  'Not recorded': 'غير مسجل',
  'No custody location': 'بلا موقع عهدة',
  'Upload document': 'رفع المستند',
  'Uploading…': 'جارٍ الرفع…',
  Authentication: 'الأصالة',
  'Document shared': 'تمت مشاركة المستند',
  'Could not share document': 'تعذرت المشاركة',
  'Please try again': 'حاول مرة أخرى',
  'Access revoked': 'تم إلغاء الوصول',
  'Could not revoke access': 'تعذر إلغاء الوصول',
  'Document uploaded': 'تم رفع المستند',
  'The private watch document was saved.': 'تم حفظ المستند الخاص بالساعة.',
  'Could not upload document': 'تعذر رفع المستند',
  'Could not open document': 'تعذر فتح المستند',
  'Location added': 'تمت إضافة الموقع',
  'It is now available for watch custody.': 'يمكن استخدامه لحفظ الساعات.',
  'Could not add location': 'تعذرت إضافة الموقع',
  'Watch registered': 'تم تسجيل الساعة',
  'The item and its initial custody event were saved.': 'تم حفظ الساعة وعهدتها الأولى.',
  'Could not register watch': 'تعذر تسجيل الساعة',
  'Custody updated': 'تم تحديث العهدة',
  'Could not update custody': 'تعذر تحديث العهدة',
  new: 'جديدة',
  pre_owned: 'مستعملة',
  mint: 'كالجديدة',
  excellent: 'ممتازة',
  very_good: 'جيدة جداً',
  good: 'جيدة',
  fair: 'مقبولة',
  unknown: 'غير معروفة',
  store: 'متجر',
  vault: 'خزنة',
  supplier: 'مورد',
  courier: 'شركة شحن',
  customer: 'عميل',
  other: 'أخرى',
  registered: 'تسجيل',
  transfer: 'نقل',
  returned: 'إرجاع',
  delivered: 'تسليم',
  received: 'استلام',
};
function useInventoryText() {
  const ar = useT().isRTL;
  return (text: string) => (ar ? (inventoryArabic[text] ?? text) : text);
}

const today = new Date().toISOString().slice(0, 10);

function WatchDocumentSharing({
  document,
  shares,
  recipients,
  onUpdated,
}: {
  document: WatchDocument;
  shares: WatchDocumentShare[];
  recipients: WatchShareRecipient[];
  onUpdated: () => Promise<void>;
}) {
  const { toast } = useToast();
  const tr = useInventoryText();
  const [recipient, setRecipient] = useState('');
  const activeShares = shares.filter((share) => share.document_id === document.id && !share.revoked_at);
  const share = async () => {
    if (!recipient) return;
    try {
      await grantWatchDocumentShare(document.id, recipient);
      setRecipient('');
      await onUpdated();
      toast({ title: tr('Document shared') });
    } catch (cause) {
      toast({
        title: tr('Could not share document'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    }
  };
  const revoke = async (id: string) => {
    try {
      await revokeWatchDocumentShare(id);
      await onUpdated();
      toast({ title: tr('Access revoked') });
    } catch (cause) {
      toast({
        title: tr('Could not revoke access'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    }
  };
  return (
    <div className="mt-2 border-t pt-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select value={recipient} onValueChange={setRecipient}>
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder={tr('Share with associated customer')} />
          </SelectTrigger>
          <SelectContent>
            {recipients.map((customer) => (
              <SelectItem key={customer.customer_user_id} value={customer.customer_user_id}>
                {customer.display_name}
                {customer.country ? ` · ${customer.country}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          className="h-8"
          disabled={!recipient}
          onClick={() => void share()}
        >
          {tr('Share')}
        </Button>
      </div>
      {activeShares.length > 0 && (
        <div className="mt-2 space-y-1 text-xs text-muted-foreground">
          {activeShares.map((item) => (
            <div key={item.id} className="flex items-center justify-between">
              <span>
                {tr('Shared with ')}{' '}
                {recipients.find((customer) => customer.customer_user_id === item.customer_user_id)
                  ?.display_name || 'customer'}
              </span>
              <button type="button" className="text-destructive" onClick={() => void revoke(item.id)}>
                {tr('Revoke')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function WatchDocuments({
  watchId,
  documents,
  onUploaded,
}: {
  watchId: string;
  documents: WatchDocument[];
  onUploaded: () => Promise<void>;
}) {
  const { toast } = useToast();
  const tr = useInventoryText();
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
      setTitle('');
      setIssuer('');
      setIssuedOn('');
      setNotes('');
      setFile(null);
      toast({ title: tr('Document uploaded'), description: tr('The private watch document was saved.') });
      await onUploaded();
    } catch (cause) {
      toast({
        title: tr('Could not upload document'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    } finally {
      setUploading(false);
    }
  };
  const openDocument = async (document: WatchDocument) => {
    try {
      window.open(await createWatchDocumentDownloadUrl(document.file_path), '_blank', 'noopener,noreferrer');
    } catch (cause) {
      toast({
        title: tr('Could not open document'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    }
  };
  return (
    <div className="mt-3 border-t pt-3">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
        <FileText className="h-3.5 w-3.5 text-primary" />
        {tr('Authentication & appraisal documents (')}
        {documents.length})
      </div>
      <div className="grid gap-2 rounded-lg bg-muted/30 p-3 sm:grid-cols-2">
        <Select value={type} onValueChange={(value) => setType(value as WatchDocument['document_type'])}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="authentication_certificate">{tr('Authentication certificate')}</SelectItem>
            <SelectItem value="appraisal">{tr('Appraisal')}</SelectItem>
          </SelectContent>
        </Select>
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={tr('Document title')}
        />
        <Input
          value={issuer}
          onChange={(event) => setIssuer(event.target.value)}
          placeholder={tr('Issuer / appraiser')}
        />
        <Input type="date" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
        <label className="flex min-w-0 cursor-pointer flex-wrap items-center gap-2 rounded-md border p-2 text-sm focus-within:ring-2">
          <span>{tr('Choose file')}</span>
          <span className="min-w-0 break-all">{file?.name}</span>
          <input
            className="sr-only"
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(event) => {
              setFile(event.target.files?.[0] || null);
              event.target.value = '';
            }}
          />
        </label>
        <Input
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder={tr('Notes (optional)')}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={uploading || !file || !title.trim()}
          onClick={() => void upload()}
        >
          <Plus className="mr-2 h-4 w-4" />
          {uploading ? tr('Uploading…') : tr('Upload document')}
        </Button>
      </div>
      {documents.length > 0 && (
        <div className="mt-2 space-y-1">
          {documents.map((document) => (
            <button
              type="button"
              key={document.id}
              onClick={() => void openDocument(document)}
              className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs hover:bg-muted"
            >
              <span>
                <span className="font-semibold">{document.title}</span>
                <span className="ml-2 text-muted-foreground">
                  {document.document_type === 'appraisal' ? tr('Appraisal') : tr('Authentication')}
                  {document.issuer ? ` · ${document.issuer}` : ''}
                </span>
              </span>
              <span className="text-primary">{tr('Open')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function WatchInventoryPage({ controls }: Pick<WatchPortalProps, 'controls'>) {
  const { pathname } = useLocation();
  const { userId } = useAuth();
  const { merchantId, checking, failed, retry } = useWatchAccess();
  const ar = useT().isRTL;
  if (checking) return <p role="status">{ar ? 'جارٍ التحقق…' : 'Checking watch access…'}</p>;
  if (!merchantId)
    return (
      <div className="space-y-3 p-5">
        <p role="alert">
          {failed
            ? ar
              ? 'تعذر التحقق من الصلاحيات'
              : 'Could not verify watch permissions.'
            : ar
              ? 'لا تملك صلاحية إدارة الساعات'
              : 'Watch management is unavailable for this account.'}
        </p>
        {failed && <Button onClick={() => void retry()}>{ar ? 'إعادة المحاولة' : 'Retry'}</Button>}
        <Link className="block underline" to="/c/home">
          {ar ? 'العودة' : 'Back to dashboard'}
        </Link>
      </div>
    );
  if (isDemoPath(pathname))
    return (
      <WatchDemo
        key={userId + ':' + merchantId + pathname}
        scope={userId + ':' + merchantId}
        controls={controls}
      />
    );
  return <DealerInventory controls={controls} key={merchantId} merchantId={merchantId} />;
}

function DealerInventory({
  merchantId,
  controls,
}: { merchantId: string } & Pick<WatchPortalProps, 'controls'>) {
  const ar = useT().isRTL;
  const { customerProfile, userId } = useAuth();
  const route = useLocation();
  const navigate = useNavigate();
  const tab = watchPage(route.pathname);
  useEffect(() => {
    document.querySelector('.watch-portal')?.scrollIntoView?.({ block: 'start' });
  }, [route.pathname, route.search]);
  const [stockFilter, setStockFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [filter, setFilter] = useState('');
  const book = useQuery({
    queryKey: ['watch-deals', userId, merchantId],
    queryFn: readDeals,
    gcTime: 0,
    refetchInterval: 30000,
    retry: 1,
  });
  const directory = useQuery({
    queryKey: ['watch-directory', userId, merchantId],
    queryFn: () => directoryRpc<Directory>('watch_directory'),
    gcTime: 0,
    retry: 1,
    refetchInterval: 20000,
  });
  const deals = book.data?.deals ?? [];
  const stockOnly = tab === 'stock';
  const [site, setSite] = useState('all');
  const { toast } = useToast();
  const tr = useInventoryText();
  const [items, setItems] = useState<WatchItem[]>([]);
  const [storedLocations, setLocations] = useState<WatchLocation[]>([]);
  const locations = useMemo(
    () => directory.data?.locations?.filter((l) => l.active) ?? storedLocations,
    [directory.data, storedLocations],
  );
  const [events, setEvents] = useState<WatchCustodyEvent[]>([]);
  const [documents, setDocuments] = useState<WatchDocument[]>([]);
  const [shares, setShares] = useState<WatchDocumentShare[]>([]);
  const [recipients, setRecipients] = useState<WatchShareRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchForm, setWatchForm] = useState({
    brand: '',
    model: '',
    reference: '',
    photoUrl: '',
    serialNumber: '',
    category: 'pre_owned' as 'new' | 'pre_owned' | 'mint',
    condition: 'unknown',
    acquisitionDate: today,
    locationId: '',
    provenanceSource: '',
    provenanceNotes: '',
    notes: '',
  });
  const [locationForm, setLocationForm] = useState({
    name: '',
    city: '',
    country: '',
    locationType: 'store',
  });
  const [transferLocation, setTransferLocation] = useState<Record<string, string>>({});

  const sequence = useRef(0);
  const load = useCallback(
    async (silent = false) => {
      const request = ++sequence.current;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [result, shareRecipients] = await Promise.all([
          listWatchInventory(merchantId),
          listWatchShareRecipients(),
        ]);
        if (request !== sequence.current) return;
        setItems(result.items);
        setLocations(result.locations);
        setEvents(result.events);
        setDocuments(result.documents);
        setShares(result.shares);
        setRecipients(shareRecipients);
      } catch (cause) {
        if (request !== sequence.current) return;
        setError(cause instanceof Error ? cause.message : 'Unable to load watch inventory');
      } finally {
        if (request === sequence.current) setLoading(false);
      }
    },
    [merchantId],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (book.dataUpdatedAt) void load(true);
  }, [book.dataUpdatedAt, load]);
  useEffect(() => {
    const watch = new URLSearchParams(route.search).get('watch');
    if (watch) {
      setSite('all');
      setFilter(watch);
    }
  }, [route.search]);

  const locationById = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations],
  );

  const inventory = items.filter((item) => item.status !== 'sold' && item.status !== 'archived');
  const sold = items.filter((item) => item.status === 'sold');
  const atSite =
    site === 'sold'
      ? sold
      : inventory.filter((item) => site === 'all' || (item.current_location_id ?? 'none') === site);
  const purchases = new Map(
    deals.filter((d) => d.side === 'buy' && !d.reversed_at).map((d) => [d.watch_id, d]),
  );
  const sales = new Map(deals.filter((d) => d.side === 'sell' && !d.reversed_at).map((d) => [d.watch_id, d]));
  const cost = (w: WatchItem) => {
    const purchase = purchases.get(w.id);
    return purchase ? costOf(purchase) : (sales.get(w.id)?.cost_qar ?? null);
  };
  const received = (w: WatchItem) =>
    purchases.has(w.id) ? purchases.get(w.id)?.delivered_at : w.acquisition_date;
  const rank = (w: WatchItem) =>
    sort === 'cost'
      ? cost(w)
      : sort === 'age'
        ? ageDays(received(w))
        : Date.parse(w.acquisition_date || w.created_at) || 0;
  const displayed = atSite
    .filter(
      (w) =>
        site === 'sold' ||
        !stockFilter ||
        (stockFilter === 'available'
          ? w.status === 'in_stock' && !sales.has(w.id)
          : stockFilter === 'reserved'
            ? sales.has(w.id)
            : (ageDays(received(w)) ?? 0) >= 60),
    )
    .filter((w) =>
      [
        w.id,
        w.brand,
        w.model,
        w.reference,
        w.serial_number,
        locationById.get(w.current_location_id ?? '')?.city,
      ]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) => highest(rank(a), rank(b)));
  const held = displayed.filter((w) => !purchases.has(w.id) || !!purchases.get(w.id)?.delivered_at);
  const costs = held.map(cost);
  const stockTotal = costs.reduce<number>((s, n) => s + (n ?? 0), 0);
  const countAt = (id: string) =>
    inventory.filter((item) => (item.current_location_id ?? 'none') === id).length;

  const submitLocation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!locationForm.name.trim() || !locationForm.city.trim()) return;
    setSaving(true);
    try {
      const first = !locations.length;
      await createWatchLocation(locationForm);
      await directory.refetch();
      setLocationForm({ name: '', city: '', country: '', locationType: 'store' });
      toast({ title: tr('Location added'), description: tr('It is now available for watch custody.') });
      await load();
      if (first && tab === 'stock') navigate('/c/watches/stock?new=buy', { replace: true });
    } catch (cause) {
      toast({
        title: tr('Could not add location'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const submitWatch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!watchForm.brand.trim() || !watchForm.model.trim()) return;
    setSaving(true);
    try {
      await createWatchItem(watchForm);
      setWatchForm({
        brand: '',
        model: '',
        reference: '',
        photoUrl: '',
        serialNumber: '',
        category: 'pre_owned',
        condition: 'unknown',
        acquisitionDate: today,
        locationId: '',
        provenanceSource: '',
        provenanceNotes: '',
        notes: '',
      });
      toast({
        title: tr('Watch registered'),
        description: tr('The item and its initial custody event were saved.'),
      });
      await load();
    } catch (cause) {
      toast({
        title: tr('Could not register watch'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const moveWatch = async (item: WatchItem) => {
    const locationId = transferLocation[item.id];
    if (!locationId) return;
    setSaving(true);
    try {
      await transferWatchCustody(item.id, locationId);
      setTransferLocation((current) => ({ ...current, [item.id]: '' }));
      toast({
        title: tr('Custody updated'),
        description: ar ? `تم نقل ${item.brand} ${item.model}` : `${item.brand} ${item.model} was moved.`,
      });
      await load();
    } catch (cause) {
      toast({
        title: tr('Could not update custody'),
        description: cause instanceof Error ? cause.message : tr('Please try again'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const locationPanel = (
    <details
      key={locations.length ? 'more' : 'first'}
      open={!locations.length}
      id="watch-locations"
      className="ch-card watch-panel"
    >
      <summary>
        <MapPin size={18} />
        {locations.length
          ? tr('Custody locations')
          : ar
            ? 'أين تحتفظ بالساعات؟'
            : 'Where do you keep your watches?'}
        <Plus size={17} />
      </summary>
      <div>
        <form onSubmit={submitLocation} className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="location-name">{ar ? 'اسم الموقع' : 'Location name'}</Label>
            <Input
              id="location-name"
              value={locationForm.name}
              onChange={(e) => setLocationForm({ ...locationForm, name: e.target.value })}
              placeholder={tr('Dubai showroom')}
              required
            />
          </div>
          <div>
            <Label htmlFor="location-city">{tr('City')}</Label>
            <Input
              id="location-city"
              value={locationForm.city}
              onChange={(e) => setLocationForm({ ...locationForm, city: e.target.value })}
              placeholder={tr('Dubai')}
              required
            />
          </div>
          <div>
            <Label htmlFor="location-country">{ar ? 'البلد (اختياري)' : 'Country (optional)'}</Label>
            <Input
              id="location-country"
              value={locationForm.country}
              onChange={(e) => setLocationForm({ ...locationForm, country: e.target.value })}
              placeholder={tr('UAE')}
            />
          </div>
          <div>
            <Label>{tr('Type')}</Label>
            <Select
              value={locationForm.locationType}
              onValueChange={(locationType) => setLocationForm({ ...locationForm, locationType })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['store', 'vault', 'supplier', 'courier', 'customer', 'other'].map((value) => (
                  <SelectItem key={value} value={value}>
                    {tr(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={saving}>
            <Plus className="mr-2 h-4 w-4" />
            {tr('Add location')}
          </Button>
        </form>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          {locations.map((location) => (
            <div key={location.id} className="rounded-lg border bg-background p-3">
              <div className="font-semibold">{location.name}</div>
              <div className="text-xs text-muted-foreground">
                {location.city}
                {location.country ? `, ${location.country}` : ''} · {tr(location.location_type)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </details>
  );
  return (
    <WatchPortal
      controls={controls}
      name={customerProfile?.display_name || merchantId}
      title={
        tab === 'dashboard'
          ? ar
            ? 'الساعات الفاخرة'
            : 'Luxury Watches'
          : tab === 'crm'
            ? ar
              ? 'إدارة العلاقات'
              : 'CRM'
            : stockOnly
              ? ar
                ? 'المخزون'
                : 'Stock'
              : ar
                ? 'طلبات البيع'
                : 'Sales orders'
      }
      subtitle={(ar ? 'التاجر المرتبط · ' : 'Linked merchant · ') + merchantId}
      count={loading || error ? undefined : inventory.length}
      countLabel={ar ? 'في المخزون' : 'In inventory'}
    >
      {!controls && (
        <WatchTabs<typeof tab>
          label={ar ? 'الساعات' : 'Watches'}
          active={tab}
          change={(key) => navigate('/c/watches' + (key === 'dashboard' ? '' : '/' + key))}
          tabs={[
            ['dashboard', ar ? 'الرئيسية' : 'Dashboard', LayoutDashboard],
            ['orders', ar ? 'الطلبات' : 'Orders', ShoppingCart],
            ['stock', ar ? 'المخزون' : 'Stock', Boxes],
            ['crm', ar ? 'العلاقات' : 'CRM', Users],
          ]}
        />
      )}
      {tab === 'dashboard' && (
        <Link className="wd-line wd-demo-entry" to={demoBase}>
          <strong>{ar ? 'عرض تجريبي' : 'Explore demo'}</strong>
          <span>{ar ? 'جرّب الشراء والبيع' : 'Practice buying and selling'} ›</span>
        </Link>
      )}
      {book.isError ? (
        <p role="alert">{ar ? 'تعذر تحميل الصفقات' : 'Could not load deals.'}</p>
      ) : (
        tab === 'dashboard' &&
        (book.data && !loading ? (
          <WatchDashboard items={items} deals={deals} locations={locations} />
        ) : (
          <p role="status">{ar ? 'تحميل…' : 'Loading…'}</p>
        ))
      )}
      {stockOnly && !locations.length && !loading && !error && locationPanel}
      {stockOnly && !loading && !error && site !== 'sold' && displayed.length > 0 && (
        <div className="wi-stock-head">
          <StockTotals
            sites={held.map((w) => locationById.get(w.current_location_id ?? '')?.city ?? tr('Unassigned'))}
            costs={costs}
            ages={held.map((w) => ageDays(received(w)))}
          />
          {(stockFilter || filter || site !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSite('all');
                setStockFilter('');
                setFilter('');
              }}
            >
              {ar ? 'إلغاء التصفية' : 'Clear filters'} ·{' '}
              {[site !== 'all' ? (locationById.get(site)?.city ?? tr('Unassigned')) : '', filter]
                .filter(Boolean)
                .join(' · ')}
            </button>
          )}
        </div>
      )}
      {directory.isError && (
        <p role="alert">
          {ar ? 'تعذر تحديث جهات الاتصال' : 'Contact sync unavailable'}{' '}
          <button onClick={() => void directory.refetch()}>{tr('Refresh')}</button>
        </p>
      )}
      {tab === 'crm' ? (
        directory.data && book.data && !book.isError ? (
          <WatchCrm
            key={new URLSearchParams(route.search).get('kind') ?? 'customer'}
            base="/c/watches"
            directory={directory.data}
            items={items}
            deals={deals}
            saveRecord={(args, link) =>
              directoryRpc<string>(link ? 'link_watch_contact' : 'save_watch_directory', args)
            }
            reload={async () => {
              await Promise.all([directory.refetch(), book.refetch(), load(true)]);
            }}
          />
        ) : (
          !directory.isError && !book.isError && <p role="status">{ar ? 'تحميل…' : 'Loading…'}</p>
        )
      ) : (
        <WatchFunds
          key={route.pathname + route.search}
          tab={tab}
          book={
            book.isError ||
            !book.data ||
            (directory.isLoading && new URLSearchParams(route.search).has('contact'))
              ? undefined
              : {
                  ...book.data,
                  contactLinks: directory.data?.links,
                  contacts: directory.data?.contacts?.filter((c) => c.active),
                }
          }
          merchantId={merchantId}
          items={items}
          locations={locations}
          reload={load}
        />
      )}
      <div hidden={tab !== 'stock'} className="wf-inventory space-y-3">
        {!loading && !error && (
          <section className="ch-card watch-panel">
            <div className={site !== 'sold' ? 'wi-tools' : ''}>
              <input
                type="search"
                aria-label={ar ? 'بحث في المخزون' : 'Search stock'}
                placeholder={
                  ar ? 'العلامة أو الموديل أو المرجع أو الرقم التسلسلي' : 'Brand, model, reference or serial'
                }
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {site !== 'sold' && (
                <WatchSort
                  filter={stockFilter}
                  onFilter={setStockFilter}
                  orders={false}
                  value={sort}
                  change={setSort}
                />
              )}
            </div>
            <div className="co-mtop">
              <h2 className="font-semibold">{ar ? 'الساعات حسب الموقع' : 'Watches by location'}</h2>
              <button
                type="button"
                className="watch-refresh"
                disabled={loading}
                onClick={() => void load()}
                aria-label={tr('Refresh')}
              >
                <RefreshCw size={16} />
              </button>
            </div>
            <div className="lw-sites flex gap-2">
              {[
                { id: 'all', label: ar ? 'الكل' : 'All', count: inventory.length },
                ...locations.map((l) => ({
                  id: l.id,
                  label: [l.city, l.name, l.country].filter(Boolean).join(' · '),
                  count: countAt(l.id),
                })),
                ...(sold.length ? [{ id: 'sold', label: ar ? 'المباعة' : 'Sold', count: sold.length }] : []),
                { id: 'none', label: ar ? 'بدون موقع' : 'Unassigned', count: countAt('none') },
              ].map(({ id, label, count }) => (
                <Button
                  key={id}
                  size="sm"
                  variant={site === id ? 'default' : 'outline'}
                  aria-pressed={site === id}
                  className="h-auto max-w-full whitespace-normal py-2"
                  onClick={() => setSite(id)}
                >
                  {label} · {count}
                </Button>
              ))}
            </div>
          </section>
        )}
        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        <Card className="ch-card watch-card">
          <CardHeader>
            <CardTitle>
              {site === 'sold'
                ? ar
                  ? 'الساعات المباعة'
                  : 'Sold watches'
                : ar
                  ? 'المخزون الحالي'
                  : 'Current inventory'}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                {displayed.length} {ar ? 'ساعة' : displayed.length === 1 ? 'item' : 'items'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{tr('Loading inventory…')}</p>
            ) : displayed.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                {site === 'all' ? tr('No watches registered yet.') : tr('No watches at this location.')}
              </div>
            ) : (
              <div className="grid gap-3">
                {displayed.map((item) => {
                  const location = item.current_location_id
                    ? locationById.get(item.current_location_id)
                    : null;
                  const history = events.filter((event) => event.watch_id === item.id);
                  const purchase = purchases.get(item.id);
                  const sale = sales.get(item.id);
                  const itemDocuments = documents.filter((document) => document.watch_id === item.id);
                  return (
                    <details
                      className="wi-card lw-piece"
                      key={item.id}
                      open={new URLSearchParams(route.search).get('watch') === item.id}
                    >
                      {purchase && site !== 'sold' ? (
                        <DealSummary
                          deal={purchase}
                          reserved={!!sale}
                          item={item}
                          city={location?.city}
                          stockTotal={purchase.delivered_at ? stockTotal : undefined}
                          bankSources={book.data?.bankSources}
                        />
                      ) : (
                        <summary className="wi-summary">
                          <WatchPhoto item={item} />
                          <strong>
                            {item.brand} {item.model}
                          </strong>
                          <span className="wi-meta">
                            <bdi>{item.reference}</bdi> {location?.city} · {tr(item.status)}
                          </span>
                          <StockFigures cost={cost(item)} total={stockTotal} date={received(item)} />
                        </summary>
                      )}
                      <div className="border-t py-3">
                        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                          <div className="min-w-0 flex-1">

                            {site !== 'sold' && (
                              <span className="wi-state" data-ok={!sale && item.status === 'in_stock'}>
                                {sale
                                  ? ar
                                    ? 'محجوزة'
                                    : 'Reserved'
                                  : purchase && !purchase.delivered_at
                                    ? ar
                                      ? 'بانتظار الاستلام'
                                      : 'Awaiting receipt'
                                    : item.status === 'in_transit'
                                      ? ar
                                        ? 'قيد النقل'
                                        : 'In transit'
                                      : item.status === 'in_stock'
                                        ? ar
                                          ? 'متاحة للبيع'
                                          : 'Available to sell'
                                        : tr(item.status)}
                              </span>
                            )}
                            {purchase && site !== 'sold' && (
                              <div className="lw-paid">
                                <bdi>
                                  {[
                                    ...new Set(
                                      purchase.payments
                                        .filter((p) => p.status !== 'cancelled' && !p.is_fee)
                                        .map((p) =>
                                          p.currency === 'USDT'
                                            ? 'USDT'
                                            : p.source === 'bank' || book.data?.bankSources.includes(p.source)
                                              ? ar
                                                ? 'بنك'
                                                : 'Bank'
                                              : ar
                                                ? 'نقد'
                                                : 'Cash',
                                        ),
                                    ),
                                    ...(purchase.trade_in_qar ? [ar ? 'مبادلة' : 'Swap'] : []),
                                  ].join(' + ') || (ar ? 'دون دفعات' : 'No payments')}
                                </bdi>{' '}
                                ·{' '}
                                {purchase.paid_qar >= purchase.total_qar
                                  ? ar
                                    ? 'مدفوع'
                                    : 'Paid'
                                  : (ar ? 'المتبقي ' : 'Due ') + qar(purchase.total_qar - purchase.paid_qar)}
                              </div>
                            )}
                            <div className="wd-stock">
                              {site !== 'sold' ? (
                                <StockFigures
                                  cost={cost(item)}
                                  total={purchase && !purchase.delivered_at ? 0 : stockTotal}
                                  date={received(item)}
                                />
                              ) : (
                                <span>
                                  {ar ? 'التكلفة' : 'Cost'} ·{' '}
                                  <bdi>
                                    {purchase
                                      ? qar(purchase.total_qar + purchase.fee_qar)
                                      : sale?.cost_qar != null
                                        ? qar(sale.cost_qar)
                                        : ar
                                          ? 'غير مسجلة'
                                          : 'Unrecorded'}
                                  </bdi>
                                </span>
                              )}
                              {sale ? (
                                <Link to={'/c/watches/orders?q=' + sale.id}>
                                  {ar ? 'عرض الطلب' : 'View order'} · {qar(sale.total_qar)}
                                </Link>
                              ) : (
                                item.status === 'in_stock' && (
                                  <>
                                    {!purchase && (
                                      <Link to={'/c/watches/stock?new=buy&item=' + item.id}>
                                        {ar ? 'تسجيل الشراء' : 'Record purchase'}
                                      </Link>
                                    )}
                                    <Link to={'/c/watches/orders?new=sell&item=' + item.id}>
                                      {ar ? 'بيع الساعة' : 'Sell watch'}
                                    </Link>
                                  </>
                                )
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {ar
                                ? tr(item.category)
                                : item.category === 'pre_owned'
                                  ? 'Pre-owned'
                                  : item.category[0].toUpperCase() + item.category.slice(1)}{' '}
                              · {item.reference || tr('No reference')}
                              {item.serial_number ? ` · S/N ${item.serial_number}` : ''} ·{' '}
                              {ar ? tr(item.condition) : item.condition.replace('_', ' ')}
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {tr('Provenance: ')} {item.provenance_source || tr('Not recorded')}
                              {item.provenance_notes ? ` · ${item.provenance_notes}` : ''}
                            </div>
                            <div className="mt-1 flex items-center gap-1 text-xs">
                              <MapPin className="h-3 w-3 text-primary" />
                              {location ? `${location.name} · ${location.city}` : tr('No custody location')}
                            </div>
                          </div>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            {item.status === 'sold' ? (
                              <span>{ar ? 'تم التسليم' : 'Delivered'}</span>
                            ) : item.status === 'in_transit' ? (
                              <span>
                                {ar ? 'قيد الشحن أو بانتظار الاستلام' : 'In transit or awaiting receipt'}
                              </span>
                            ) : (
                              <>
                                <Select
                                  value={transferLocation[item.id] || ''}
                                  onValueChange={(value) =>
                                    setTransferLocation((current) => ({ ...current, [item.id]: value }))
                                  }
                                >
                                  <SelectTrigger className="w-full sm:w-[220px]">
                                    <SelectValue placeholder={tr('Move to location')} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {locations
                                      .filter((candidate) => candidate.id !== item.current_location_id)
                                      .map((candidate) => (
                                        <SelectItem key={candidate.id} value={candidate.id}>
                                          {candidate.name} · {candidate.city}
                                        </SelectItem>
                                      ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  variant="outline"
                                  disabled={saving || !transferLocation[item.id]}
                                  onClick={() => void moveWatch(item)}
                                >
                                  <ArrowRightLeft className="mr-2 h-4 w-4" />
                                  {tr('Move')}
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                        <details className="mt-3 border-t pt-3">
                          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
                            {tr('Custody history (')}
                            {history.length})
                          </summary>
                          <div className="mt-2 space-y-2">
                            {history.map((event) => (
                              <div key={event.id} className="flex items-start justify-between gap-4 text-xs">
                                <div>
                                  <span className="font-semibold capitalize">{tr(event.event_type)}</span>
                                  {event.to_location_id
                                    ? ` · ${locationById.get(event.to_location_id)?.name || 'Location'}`
                                    : ''}
                                  {event.note ? ` · ${event.note}` : ''}
                                </div>
                                <time className="shrink-0 text-muted-foreground">
                                  {new Date(event.occurred_at).toLocaleString()}
                                </time>
                              </div>
                            ))}
                          </div>
                        </details>
                        <details className="watch-files">
                          <summary>{tr('Documents')}</summary>
                          <WatchDocuments watchId={item.id} documents={itemDocuments} onUploaded={load} />
                          <div className="mt-2 space-y-2">
                            {itemDocuments.map((document) => (
                              <WatchDocumentSharing
                                key={document.id}
                                document={document}
                                shares={shares}
                                recipients={recipients}
                                onUpdated={load}
                              />
                            ))}
                          </div>
                        </details>
                      </div>
                    </details>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid min-w-0 gap-3">
          <details className="ch-card watch-panel">
            <summary>
              <Watch size={18} />
              {ar ? 'إضافة ساعة سابقة بدون حركة مالية' : 'Register opening stock without payment'}
              <Plus size={17} />
            </summary>
            <div>
              <form onSubmit={submitWatch} className="grid gap-4 sm:grid-cols-2">
                <WatchScanButton
                  onRead={(w) =>
                    setWatchForm((f) => ({
                      ...f,
                      brand: w.brand || f.brand,
                      model: w.model || f.model,
                      reference: w.reference || f.reference,
                      serialNumber: w.serialNumber || f.serialNumber,
                    }))
                  }
                />
                <WatchLookup
                  value={watchForm}
                  onChange={(values) => setWatchForm({ ...watchForm, ...values })}
                />
                <div>
                  <Label htmlFor="watch-serial">{tr('Serial number')}</Label>
                  <Input
                    id="watch-serial"
                    value={watchForm.serialNumber}
                    onChange={(e) => setWatchForm({ ...watchForm, serialNumber: e.target.value })}
                  />
                </div>
                <div>
                  <Label>{tr('Category')}</Label>
                  <Select
                    value={watchForm.category}
                    onValueChange={(category) =>
                      setWatchForm({ ...watchForm, category: category as 'new' | 'pre_owned' | 'mint' })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['new', 'pre_owned', 'mint'].map((value) => (
                        <SelectItem key={value} value={value}>
                          {ar
                            ? tr(value)
                            : value === 'pre_owned'
                              ? 'Pre-owned'
                              : value[0].toUpperCase() + value.slice(1)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>{tr('Condition')}</Label>
                  <Select
                    value={watchForm.condition}
                    onValueChange={(condition) => setWatchForm({ ...watchForm, condition })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['new', 'excellent', 'very_good', 'good', 'fair', 'unknown'].map((value) => (
                        <SelectItem key={value} value={value}>
                          {ar ? tr(value) : value.replace('_', ' ')}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="watch-date">{tr('Acquisition date')}</Label>
                  <Input
                    id="watch-date"
                    type="date"
                    value={watchForm.acquisitionDate}
                    onChange={(e) => setWatchForm({ ...watchForm, acquisitionDate: e.target.value })}
                    required
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label>{tr('Initial location')}</Label>
                  <Select
                    value={watchForm.locationId}
                    onValueChange={(locationId) => setWatchForm({ ...watchForm, locationId })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={tr('Select custody location')} />
                    </SelectTrigger>
                    <SelectContent>
                      {locations.map((location) => (
                        <SelectItem key={location.id} value={location.id}>
                          {location.name} · {location.city}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="watch-provenance-source">{tr('Provenance source')}</Label>
                  <Input
                    id="watch-provenance-source"
                    value={watchForm.provenanceSource}
                    onChange={(e) => setWatchForm({ ...watchForm, provenanceSource: e.target.value })}
                    placeholder={tr('Authorised dealer, auction, client')}
                  />
                </div>
                <div>
                  <Label htmlFor="watch-provenance-notes">{tr('Provenance notes')}</Label>
                  <Input
                    id="watch-provenance-notes"
                    value={watchForm.provenanceNotes}
                    onChange={(e) => setWatchForm({ ...watchForm, provenanceNotes: e.target.value })}
                    placeholder={tr('Box, papers, service history')}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="watch-notes">{tr('Notes')}</Label>
                  <Textarea
                    id="watch-notes"
                    value={watchForm.notes}
                    onChange={(e) => setWatchForm({ ...watchForm, notes: e.target.value })}
                    placeholder={tr('Condition or provenance notes')}
                  />
                </div>
                <Button type="submit" disabled={saving}>
                  <Plus className="mr-2 h-4 w-4" />
                  {tr('Save watch')}
                </Button>
              </form>
            </div>
          </details>

          {locations.length > 0 && locationPanel}
        </div>
      </div>
    </WatchPortal>
  );
}
