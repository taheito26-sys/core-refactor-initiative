import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import type { Report } from './watch-reports';
import { qar } from './watch-deals';

export function WatchExport({ getReport }: { getReport: () => Promise<Report> }) {
  const ar = useT().isRTL;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(false);
  async function save(format: 'pdf' | 'xlsx') {
    setBusy(format);
    setError(false);
    try {
      const { downloadReport } = await import('./watch-export');
      await downloadReport(await getReport(), format);
    } catch {
      setError(true);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(['pdf', 'xlsx'] as const).map((format) => (
        <Button
          type="button"
          key={format}
          variant="outline"
          size="sm"
          disabled={!!busy}
          onClick={() => void save(format)}
        >
          {busy === format ? '…' : format.toUpperCase()}
        </Button>
      ))}
      {error && (
        <span role="alert">
          {ar ? 'تعذر التصدير. حدّث الصفحة.' : 'Export unavailable. Refresh and retry.'}
        </span>
      )}
    </div>
  );
}

export function WatchReport({ report, getReport }: { report: Report; getReport: () => Promise<Report> }) {
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="flex flex-wrap justify-between gap-3">
        {report.totals.map(([label, value]) => (
          <div key={label}>
            {label}
            <bdi dir="ltr" className="block font-bold">
              {qar(value)}
            </bdi>
          </div>
        ))}
        <WatchExport getReport={getReport} />
      </div>
      <details>
        <summary className="cursor-pointer">
          {report.title} ({report.rows.length}) · UTC+3
        </summary>
        <div className="mt-2 max-h-80 overflow-auto">
          {report.rows.map((row, index) => (
            <dl key={index} className="grid grid-cols-2 gap-2 border-t py-2 md:flex md:justify-between">
              {row.map((v, i) => (
                <div key={i} className="min-w-0 break-words">
                  <dt className="text-xs text-muted-foreground">{report.columns[i]}</dt>
                  <dd>
                    <bdi>{typeof v === 'number' ? qar(v) : v || '—'}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
      </details>
    </div>
  );
}
