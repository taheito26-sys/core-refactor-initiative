import { useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { RefreshCw, Trash2, Loader2, PlugZap } from 'lucide-react';
import { toast } from 'sonner';
import { connectExchange, disconnectExchange, syncExchange } from '../api';
import { useExchangeCredentials, useInvalidateExchangeData } from '../hooks/useExchangeCredentials';
import { EXCHANGE_IDS, EXCHANGE_LABELS, isWalletId, type ExchangeId } from '../types';
import { useT } from '@/lib/i18n';
import { cleanTronAddress, tronAddressHex } from '../../../../supabase/functions/_shared/tron';

function ExchangeConnectForm({ exchange, usedAddresses, onConnected }: { exchange: ExchangeId; usedAddresses: string[]; onConnected: () => void }) {
  const t = useT();
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [saving, setSaving] = useState(false);
  // The address is read from the box itself: some phones fill it without sending a change event.
  const addressRef = useRef<HTMLInputElement>(null);

  const handleConnect = async () => {
    const wallet = isWalletId(exchange);
    const key = wallet ? cleanTronAddress(addressRef.current?.value ?? '') : apiKey.trim();
    if (wallet && !(await tronAddressHex(key))) {
      // The length tells a cut-off or doubled paste apart from a mistyped character.
      toast.error(`${t('walletAddressInvalid')} (${key.length}/34)`);
      return;
    }
    if (wallet && usedAddresses.includes(key)) {
      toast.error(t('walletAddressUsed'));
      return;
    }
    if (!wallet && (!apiKey.trim() || !apiSecret.trim())) {
      toast.error('API key and secret are required');
      return;
    }
    if (exchange === 'okx' && !passphrase.trim()) {
      toast.error('OKX requires an API passphrase');
      return;
    }
    setSaving(true);
    try {
      await connectExchange({ exchange, apiKey: key, apiSecret: apiSecret.trim(), passphrase: passphrase.trim() || undefined });
      toast.success(`${EXCHANGE_LABELS[exchange]} connected — syncing now`);
      setApiKey('');
      if (addressRef.current) addressRef.current.value = '';
      setApiSecret('');
      setPassphrase('');
      onConnected();
      // Best-effort: don't block on the first sync, and don't fail the
      // connect flow if it errors -- the auto-sync loop will retry.
      syncExchange(exchange, 'all').then(onConnected).catch(() => {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <span className="font-medium">{EXCHANGE_LABELS[exchange]}</span>
        <Badge variant="outline">Not connected</Badge>
      </div>
      {isWalletId(exchange) ? (
        <div className="space-y-1">
          <Label className="text-xs">{t('walletAddressLabel')}</Label>
          <Input ref={addressRef} defaultValue="" placeholder="T..." autoComplete="off" spellCheck={false} dir="ltr" />
        </div>
      ) : (
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">API Key</Label>
          <Input value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API key" autoComplete="off" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">API Secret</Label>
          <Input value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} placeholder="API secret" type="password" autoComplete="off" />
        </div>
        {exchange === 'okx' && (
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">API Passphrase</Label>
            <Input value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="Passphrase" type="password" autoComplete="off" />
          </div>
        )}
      </div>
      )}
      <Button size="sm" onClick={handleConnect} disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
        Connect
      </Button>
      <p className="text-xs text-muted-foreground">
        {isWalletId(exchange) ? t('walletAddressOnly') : 'Use a read-only API key (no withdrawal permission). Keys are stored per-account and never shown again.'}
      </p>
    </div>
  );
}

export function ExchangeConnectionsCard() {
  const { data: credentials, isLoading } = useExchangeCredentials();
  const invalidate = useInvalidateExchangeData();
  const [syncingExchange, setSyncingExchange] = useState<ExchangeId | null>(null);

  const connected = new Set((credentials ?? []).map((c) => c.exchange));
  const usedAddresses = (credentials ?? []).filter((c) => isWalletId(c.exchange)).map((c) => c.api_key);

  const handleSync = async (exchange: ExchangeId) => {
    setSyncingExchange(exchange);
    try {
      const result = await syncExchange(exchange, 'all');
      toast.success(`${EXCHANGE_LABELS[exchange]} synced: ${result.balances ?? 0} balances, ${result.p2pOrders ?? 0} P2P orders, ${result.transfers ?? 0} transfers`);
      if (result.errors) {
        for (const [section, msg] of Object.entries(result.errors)) {
          toast.warning(`${EXCHANGE_LABELS[exchange]} ${section}: ${msg}`);
        }
      }
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncingExchange(null);
    }
  };

  const handleDisconnect = async (exchange: ExchangeId) => {
    try {
      await disconnectExchange(exchange);
      toast.success(`${EXCHANGE_LABELS[exchange]} disconnected`);
      invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disconnect');
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connected Exchanges &amp; Wallets</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!isLoading &&
          (credentials ?? []).map((c) => (
            <div key={c.id} className="space-y-1 rounded-md border p-3">
              <div className="flex items-center justify-between">
                <span className="font-medium">{EXCHANGE_LABELS[c.exchange]}</span>
                <Badge variant="secondary">Connected · {c.api_key.slice(0, 4)}…{c.api_key.slice(-4)}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {c.last_synced_at
                  ? <>Auto-synced · last {new Date(c.last_synced_at).toLocaleString()}</>
                  : 'Syncing for the first time…'}
                {c.last_sync_error && <span className="text-destructive"> · Error: {c.last_sync_error}</span>}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" className="text-xs" onClick={() => handleSync(c.exchange)} disabled={syncingExchange === c.exchange}>
                  {syncingExchange === c.exchange ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Sync now
                </Button>
                <Button size="sm" variant="ghost" className="text-xs" onClick={() => handleDisconnect(c.exchange)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Disconnect
                </Button>
              </div>
            </div>
          ))}

        {EXCHANGE_IDS
          .filter((ex) => !connected.has(ex))
          .map((ex) => (
            <ExchangeConnectForm key={ex} exchange={ex} usedAddresses={usedAddresses} onConnected={invalidate} />
          ))}
      </CardContent>
    </Card>
  );
}
