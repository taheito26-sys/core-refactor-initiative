import { useEffect, useMemo, useState } from 'react';
import { Link2, Link2Off, Plus, RefreshCw, Search, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import type { CashAccount } from '@/lib/tracker-helpers';
import { useBankSmsBalances } from './useBankSmsBalances';
import { officialBankName, smsLinkKey, unlinkedCandidates } from './links';
import type { ParsedBalance } from './parser';

/** Currencies a cash account can hold. */
const LINKABLE_CURRENCIES = new Set(['QAR', 'USDT', 'USD', 'EGP']);

export type SmsLinkTarget = { kind: 'new' } | { kind: 'existing'; accountId: string };

interface Props {
  accounts: CashAccount[];
  balances: Map<string, number>;
  onLink: (sms: ParsedBalance, target: SmsLinkTarget) => void;
  onUnlink: (accountId: string) => void;
  /** Receives every balance read, so the page can bring linked accounts in line. */
  onBalances?: (balances: ParsedBalance[]) => void;
}

/**
 * Android-only. Lists the banks found in SMS so the merchant can link each one
 * to a cash account; after that only linked banks are read and their SMS
 * balance drives the account. Renders nothing elsewhere.
 */
export function BankSmsBalancesPanel({ accounts, balances, onLink, onUnlink, onBalances }: Props) {
  const t = useT();
  const linked = accounts.filter((a) => a.smsLink);
  const senders = useMemo(() => linked.map((a) => a.smsLink!.sender), [linked]);
  const sms = useBankSmsBalances(senders);
  const [adding, setAdding] = useState<string | null>(null);
  const [target, setTarget] = useState<string>('new');

  const latestByKey = useMemo(() => {
    const map = new Map<string, ParsedBalance>();
    for (const b of sms.balances) {
      const key = smsLinkKey(b);
      const seen = map.get(key);
      if (!seen || b.smsTimestamp > seen.smsTimestamp) map.set(key, b);
    }
    return map;
  }, [sms.balances]);
  const candidates = useMemo(
    () => unlinkedCandidates(sms.balances, accounts, sms.ignored).filter((c) => LINKABLE_CURRENCIES.has(c.currency)),
    [sms.balances, accounts, sms.ignored],
  );

  useEffect(() => { onBalances?.(sms.balances); }, [sms.balances, onBalances]);

  if (!sms.supported) return null;
  const locale = t.lang === 'ar' ? 'ar' : 'en';
  const money = (n: number, cur: string) => `${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
  const label = (b: Pick<ParsedBalance, 'sender'>) => officialBankName(b.sender);

  const confirm = (c: ParsedBalance) => {
    onLink(c, target === 'new' ? { kind: 'new' } : { kind: 'existing', accountId: target });
    setAdding(null);
    setTarget('new');
  };

  return (
    <section className="rounded-lg border bg-card p-3 text-card-foreground" aria-label={t('smsBalTitle')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Smartphone className="h-4 w-4" />
          {t('smsBalTitle')}
        </h3>
        {sms.permission === 'granted' && linked.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void sms.sync()} disabled={sms.syncing}>
            <RefreshCw className={`h-4 w-4 ${sms.syncing ? 'animate-spin' : ''}`} />
            <span className="ms-1">{t('smsBalRefresh')}</span>
          </Button>
        )}
      </div>

      {sms.permission === 'denied' ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('smsBalDenied')}</p>
      ) : sms.permission !== 'granted' ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-muted-foreground">{t('smsBalEnableDesc')}</p>
          <Button size="sm" onClick={() => void sms.requestAccess()}>{t('smsBalEnable')}</Button>
        </div>
      ) : (
        <>
          {linked.length > 0 && (
            <ul className="mt-2 divide-y">
              {linked.map((a) => {
                const link = a.smsLink!;
                const last = latestByKey.get(smsLinkKey(link));
                return (
                  <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium">
                        <Link2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="truncate">{a.name}</span>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {[a.name !== label(link) ? label(link) : '', last ? `${t('smsBalAsOf')} ${new Date(last.smsTimestamp).toLocaleString(locale)}` : '']
                          .filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="font-semibold tabular-nums" dir="ltr">{money(last?.balance ?? balances.get(a.id) ?? 0, a.currency)}</span>
                      <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`${t('smsUnlink')} · ${a.name}`} title={t('smsUnlink')} onClick={() => onUnlink(a.id)}>
                        <Link2Off className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {candidates.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-medium text-muted-foreground">{t('smsFoundTitle')}</p>
              <ul className="mt-1 divide-y">
                {candidates.map((c) => {
                  const key = smsLinkKey(c);
                  const options = accounts.filter((a) => a.status === 'active' && a.type === 'bank' && !a.smsLink && a.currency === c.currency);
                  return (
                    <li key={key} className="py-2 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium">{label(c)}</div>
                          <div className="text-xs text-muted-foreground">
                            {money(c.balance, c.currency)} · {t('smsBalAsOf')} {new Date(c.smsTimestamp).toLocaleDateString(locale)}
                          </div>
                        </div>
                        {adding !== key && (
                          <div className="flex shrink-0 gap-1">
                            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { setAdding(key); setTarget('new'); }}>
                              <Plus className="h-3.5 w-3.5" />{t('smsAddToCash')}
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => sms.ignore(key)}>
                              {t('smsIgnore')}
                            </Button>
                          </div>
                        )}
                      </div>
                      {adding === key && (
                        <div className="mt-2 space-y-2 rounded-md border p-2">
                          <label className="block text-xs text-muted-foreground">
                            {t('smsLinkTo')}
                            <select
                              className="mt-1 block w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground"
                              value={target}
                              onChange={(e) => setTarget(e.target.value)}
                            >
                              <option value="new">{t('smsNewAccount')}: {label(c)}</option>
                              {options.map((a) => <option key={a.id} value={a.id}>{a.name} · {money(balances.get(a.id) ?? 0, a.currency)}</option>)}
                            </select>
                          </label>
                          <p className="text-xs text-muted-foreground">{t('smsLinkExplain')}</p>
                          <div className="flex gap-2">
                            <Button size="sm" className="h-7 px-3 text-xs" onClick={() => confirm(c)}>{t('smsLinkConfirm')}</Button>
                            <Button size="sm" variant="ghost" className="h-7 px-3 text-xs" onClick={() => setAdding(null)}>{t('cancel')}</Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {linked.length === 0 && candidates.length === 0 && (
            <p className="mt-2 text-sm text-muted-foreground">{sms.syncing ? t('smsSearching') : t('smsNoBanksFound')}</p>
          )}

          <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
            <p className="text-xs text-muted-foreground">{t('smsOnlyLinkedNote')}</p>
            <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={() => void sms.discover()} disabled={sms.syncing}>
              <Search className="h-3.5 w-3.5" />
              <span className="ms-1">{t('smsFindBanks')}</span>
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
