import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { WatchReceipts } from './WatchReceipts';
import { WatchTabs } from './WatchPortal';
import { readReceipts } from './watch-deals';
import { FileText, Watch, ReceiptText, ChartNoAxesColumn, FolderOpen } from 'lucide-react';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import {
  createWatchDocumentDownloadUrl,
  listSharedWatchDocuments,
  type SharedWatchDocument,
} from '@/features/watches/watch-inventory';

// Ordinary buyers keep their private sales records inline on the existing home page.
export function WatchPurchaseRecords() {
  const { userId } = useAuth();
  const ar = useT().isRTL;
  const title = ar ? 'إيصالات الساعات' : 'Watch receipts';
  const [tab, setTab] = useState<'history' | 'statement' | 'files'>('history');
  const receipts = useQuery({
    queryKey: ['watch-receipts', userId],
    queryFn: readReceipts,
    enabled: !!userId,
    gcTime: 0,
    retry: 1,
    refetchInterval: 60000,
  });

  const docs = useSharedDocuments(userId);
  if ((receipts.isError || !receipts.data?.length) && (docs.isError || !docs.data?.length)) return null;
  return (
    <details className="watch-body ch-card p-3">
      <summary className="cursor-pointer font-bold">{title}</summary>
      <WatchTabs<typeof tab>
        label={title}
        active={tab}
        change={setTab}
        tabs={[
          ['history', ar ? 'المشتريات' : 'Purchases', ReceiptText],
          ['statement', ar ? 'الكشف' : 'Statement', ChartNoAxesColumn],
          ['files', ar ? 'المستندات' : 'Documents', FolderOpen],
        ]}
      />
      {tab === 'files' ? (
        <BuyerDocuments docs={docs} />
      ) : receipts.isError ? (
        <p role="alert">{ar ? 'تعذر تحميل الإيصالات' : 'Receipts unavailable.'}</p>
      ) : receipts.isLoading ? (
        <p>{ar ? 'تحميل المشتريات…' : 'Loading purchases…'}</p>
      ) : !receipts.data?.length ? (
        <div className="ch-card watch-empty">
          <Watch />
          {ar ? 'لا توجد مشتريات مرتبطة.' : 'No linked purchases.'}
        </div>
      ) : (
        <WatchReceipts key={userId} data={receipts.data} statement={tab === 'statement'} />
      )}
    </details>
  );
}
function useSharedDocuments(userId: string | null | undefined) {
  return useQuery({
    queryKey: ['watch-shared-documents', userId],
    queryFn: listSharedWatchDocuments,
    enabled: !!userId,
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
    refetchOnWindowFocus: 'always',
  });
}
function BuyerDocuments({ docs }: { docs: ReturnType<typeof useSharedDocuments> }) {
  const ar = useT().isRTL;
  const { toast } = useToast();
  async function open(doc: SharedWatchDocument) {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const result = await docs.refetch({ throwOnError: true });
      if (!result.data?.some((d) => d.id === doc.id && d.file_path === doc.file_path)) throw Error();
      const url = await createWatchDocumentDownloadUrl(doc.file_path);
      (tab ?? window).location.replace(url);
    } catch {
      tab?.close();
      toast({ title: ar ? 'تعذر فتح المستند' : 'Document unavailable', variant: 'destructive' });
    }
  }
  return (
    <Card className="ch-card watch-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Watch className="h-4 w-4 text-primary" />
          {ar ? 'شهادات الأصالة والتقييمات' : 'Certificates & appraisals'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {docs.isError ? (
          <p role="alert">{ar ? 'تعذر تحميل المستندات' : 'Documents unavailable'}</p>
        ) : docs.isLoading ? (
          <p>{ar ? 'تحميل المستندات…' : 'Loading documents…'}</p>
        ) : !docs.data?.length ? (
          <p>{ar ? 'لم تتم مشاركة مستندات معك بعد.' : 'No documents shared with you yet.'}</p>
        ) : (
          docs.data.map((doc) => (
            <div
              key={doc.id}
              className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 break-words">
                <strong>
                  {doc.brand} {doc.model} · {doc.reference}
                </strong>
                <p>
                  {doc.document_type === 'appraisal'
                    ? ar
                      ? 'تقييم'
                      : 'Appraisal'
                    : ar
                      ? 'شهادة أصالة'
                      : 'Authentication certificate'}{' '}
                  · {doc.issued_on}
                </p>
                <p className="text-muted-foreground">
                  <FileText className="inline h-3 w-3" /> {doc.title} {doc.issuer}
                </p>
              </div>
              <Button variant="outline" onClick={() => void open(doc)}>
                {ar ? 'فتح المستند' : 'Open document'}
              </Button>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
