import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Eye, EyeOff, Fingerprint, KeyRound, Lock, Plus, RotateCcw, Search, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/auth-context';
import { useT } from '@/lib/i18n';
import { appendEntries, createVault, loadVault, savePassphrase, type VaultData, type VaultRow } from './api';
import {
  createVaultKeys, exportDataKey, importDataKey, openEntry, rewrapPassphrase, sealEntry, unlockVault,
  type UnlockMethod, type VaultHeader, type VaultPayload,
} from './crypto';
import { clearFingerprintKey, fingerprintStatus, readFingerprintKey, storeFingerprintKey } from './fingerprint';
import './vault.css';

const MIN_PASSPHRASE = 10;
const IDLE_LOCK_MS = 3 * 60_000;
const HIDDEN_LOCK_MS = 60_000;

interface Entry {
  id: string;
  current: VaultPayload;
  older: VaultPayload[];
}

interface Draft { id: string | null; title: string; secret: string; note: string }

/** Keyboards must not learn, correct or suggest anything typed here. */
const PRIVATE_INPUT = { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false } as const;

async function decryptAll(key: CryptoKey, userId: string, rows: VaultRow[]) {
  const versions = new Map<string, VaultPayload[]>();
  let unreadable = 0;
  for (const row of rows) {
    try {
      const payload = await openEntry(key, userId, row);
      versions.set(row.entry_id, [payload, ...(versions.get(row.entry_id) ?? [])]);
    } catch {
      unreadable += 1;
    }
  }
  const entries: Entry[] = [...versions].map(([id, [current, ...older]]) => ({ id, current, older }))
    .sort((a, b) => b.current.savedAt - a.current.savedAt);
  return { entries, unreadable };
}

export function SecretVault() {
  const t = useT();
  const { userId } = useAuth();
  const [data, setData] = useState<VaultData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [unreadable, setUnreadable] = useState(0);
  const [busy, setBusy] = useState(false);

  const [method, setMethod] = useState<UnlockMethod>('passphrase');
  const [secret, setSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState<{ header: VaultHeader; recoveryCode: string; key: CryptoKey } | null>(null);
  const [codeSaved, setCodeSaved] = useState(false);

  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [showDraft, setShowDraft] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [finger, setFinger] = useState({ available: false, enrolled: false });
  const [useFinger, setUseFinger] = useState(true);
  const askedFinger = useRef(false);
  const [backup, setBackup] = useState<{ userId: string; header: VaultHeader; rows: VaultRow[] } | null>(null);

  const reload = useCallback(async () => {
    if (!userId) return null;
    setLoadFailed(false);
    try {
      const next = await loadVault(userId);
      setData(next);
      return next;
    } catch {
      setLoadFailed(true);
      return null;
    }
  }, [userId]);

  useEffect(() => { void reload(); }, [reload]);

  const refreshFinger = useCallback(async () => {
    if (userId) setFinger(await fingerprintStatus(userId));
  }, [userId]);

  useEffect(() => { void refreshFinger(); }, [refreshFinger]);

  const lock = useCallback(() => {
    setKey(null);
    setEntries([]);
    setDraft(null);
    setShown(null);
    setSecret('');
    setPassphrase('');
    setConfirm('');
    setBackup(null);
    setSearch('');
  }, []);

  // Locks itself when left alone or left in the background.
  useEffect(() => {
    if (!key) return undefined;
    let idle = window.setTimeout(lock, IDLE_LOCK_MS);
    let hiddenAt = 0;
    const touch = () => { window.clearTimeout(idle); idle = window.setTimeout(lock, IDLE_LOCK_MS); };
    const visibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > HIDDEN_LOCK_MS) lock();
    };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.clearTimeout(idle);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [key, lock]);

  const open = async (dataKey: CryptoKey, rows: VaultRow[]) => {
    const result = await decryptAll(dataKey, userId!, rows);
    setEntries(result.entries);
    setUnreadable(result.unreadable);
    setKey(dataKey);
    setSecret('');
    setPassphrase('');
    setConfirm('');
  };

  const run = async (work: () => Promise<void>, failure: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      console.warn('Vault action failed', error instanceof Error ? error.message : 'unknown');
      toast.error(failure);
    } finally {
      setBusy(false);
    }
  };

  /** Saves the key behind the fingerprint. Declining it never blocks opening the vault. */
  const enableFinger = async (header: VaultHeader, phrase: string) => {
    if (!finger.available || !useFinger) return;
    try {
      await storeFingerprintKey(userId!, await exportDataKey(header, phrase), t('vaultHeading'), t('cancel'));
      toast.success(t('vaultFingerOn'));
    } catch {
      toast.error(t('vaultFingerNotSet'));
    }
    await refreshFinger();
  };

  const openWithFinger = async () => {
    setBusy(true);
    try {
      const stored = await readFingerprintKey(userId!, t('vaultHeading'), t('vaultUsePassShort'));
      const latest = await reload();
      if (latest?.header) await open(await importDataKey(stored), latest.rows);
    } catch {
      // Cancelled, or the phone's fingerprints changed: the passphrase form stays.
      await refreshFinger();
    } finally {
      setBusy(false);
    }
  };

  // Asks for the finger as soon as the locked vault is shown, once per visit.
  useEffect(() => {
    if (key || askedFinger.current || !finger.enrolled || !data?.header) return;
    askedFinger.current = true;
    void openWithFinger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, finger.enrolled, data]);

  const turnFingerOff = async () => {
    await clearFingerprintKey(userId!);
    await refreshFinger();
    toast.success(t('vaultFingerOff'));
  };

  const passphraseOk = () => {
    if (passphrase.length < MIN_PASSPHRASE) { toast.error(t('vaultPassShort')); return false; }
    if (passphrase !== confirm) { toast.error(t('vaultPassMismatch')); return false; }
    return true;
  };

  const startSetup = () => {
    if (!passphraseOk()) return;
    void run(async () => { setCodeSaved(false); setPending(await createVaultKeys(passphrase)); }, t('vaultSaveFailed'));
  };

  const finishSetup = () => run(async () => {
    if (!pending) return;
    await createVault(pending.header);
    await reload();
    await open(pending.key, []);
    await enableFinger(pending.header, passphrase);
    setPending(null);
  }, t('vaultSaveFailed'));

  const unlock = () => run(async () => {
    const latest = await reload();
    if (!latest?.header) return;
    const phrase = secret;
    await open(await unlockVault(latest.header, phrase, method), latest.rows);
    if (!finger.enrolled) await enableFinger(latest.header, phrase);
  }, t('vaultWrong'));

  const resetPassphrase = () => {
    if (!data?.header || !passphraseOk()) return;
    const header = data.header;
    void run(async () => {
      await savePassphrase(userId!, await rewrapPassphrase(header, secret, passphrase));
      const latest = await reload();
      if (latest?.header) await open(await unlockVault(latest.header, passphrase, 'passphrase'), latest.rows);
      setMethod('passphrase');
      toast.success(t('vaultPassChanged'));
    }, t('vaultWrong'));
  };

  /** Every change is a new version, so earlier values stay recoverable. */
  const write = (changes: { id: string; payload: VaultPayload }[]) => run(async () => {
    if (!key) return;
    await appendEntries(await Promise.all(changes.map(c => sealEntry(key, userId!, c.id, c.payload))));
    const latest = await reload();
    if (latest) await open(key, latest.rows);
    setDraft(null);
    toast.success(t('vaultSaved'));
  }, t('vaultSaveFailed'));

  const saveDraft = () => {
    if (!draft || !draft.title.trim() || !draft.secret) { toast.error(t('vaultNeedsFields')); return; }
    void write([{
      id: draft.id ?? crypto.randomUUID(),
      payload: { title: draft.title.trim(), secret: draft.secret, note: draft.note, savedAt: Date.now() },
    }]);
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('vaultCopied'));
      // Best effort: browsers refuse this once the app is in the background.
      window.setTimeout(() => { navigator.clipboard.writeText('').catch(() => undefined); }, 60_000);
    } catch {
      toast.error(t('vaultCopyFailed'));
    }
  };

  const downloadBackup = () => {
    if (!data?.header) return;
    const file = new Blob([JSON.stringify({ format: 'tracker-vault', userId, header: data.header, rows: data.rows })], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = `vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  };

  const pickBackup = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.format !== 'tracker-vault' || !parsed.header || !Array.isArray(parsed.rows)) throw new Error('format');
      setBackup(parsed);
      setSecret('');
    } catch {
      toast.error(t('vaultBackupBad'));
    }
  };

  const restoreBackup = () => run(async () => {
    if (!backup || !key) return;
    const method: UnlockMethod = secret.replace(/[^0-9a-z]/gi, '').length === 32 && secret.includes('-') ? 'recovery' : 'passphrase';
    const oldKey = await unlockVault(backup.header, secret, method);
    const restored = (await decryptAll(oldKey, backup.userId, backup.rows)).entries;
    const have = new Set(entries.map(e => JSON.stringify([e.current.title, e.current.secret, e.current.note])));
    const missing = restored.filter(e => !e.current.deleted && !have.has(JSON.stringify([e.current.title, e.current.secret, e.current.note])));
    await appendEntries(await Promise.all(missing.map(e => sealEntry(key, userId!, crypto.randomUUID(), e.current))));
    const latest = await reload();
    if (latest) await open(key, latest.rows);
    setBackup(null);
    toast.success(`${t('vaultRestored')}: ${missing.length}`);
  }, t('vaultWrong'));

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter(e => !!e.current.deleted === showDeleted
      && (!q || `${e.current.title} ${e.current.note}`.toLowerCase().includes(q)));
  }, [entries, search, showDeleted]);
  const liveCount = entries.filter(e => !e.current.deleted).length;
  const deletedCount = entries.length - liveCount;

  const passwordFields = (
    <>
      <input {...PRIVATE_INPUT} type="password" className="vlt-input" value={passphrase} onChange={e => setPassphrase(e.target.value)} placeholder={t('vaultNewPass')} aria-label={t('vaultNewPass')} />
      <input {...PRIVATE_INPUT} type="password" className="vlt-input" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder={t('vaultConfirmPass')} aria-label={t('vaultConfirmPass')} />
    </>
  );

  const fingerChoice = finger.available && !finger.enrolled && (
    <label className="vlt-check"><input type="checkbox" checked={useFinger} onChange={e => setUseFinger(e.target.checked)} />{t('vaultFingerUse')}</label>
  );

  let body;
  if (loadFailed) {
    body = (
      <div className="vlt-card">
        <p>{t('vaultLoadFailed')}</p>
        <button type="button" className="vlt-primary" onClick={() => void reload()}>{t('vaultRetry')}</button>
      </div>
    );
  } else if (!data) {
    body = <div className="vlt-card"><p>{t('vaultLoading')}</p></div>;
  } else if (pending) {
    body = (
      <div className="vlt-card">
        <h3>{t('vaultRecoveryTitle')}</h3>
        <p>{t('vaultRecoveryHint')}</p>
        <code className="vlt-code" dir="ltr">{pending.recoveryCode}</code>
        <button type="button" className="vlt-ghost" onClick={() => void copy(pending.recoveryCode)}><Copy />{t('vaultCopy')}</button>
        <label className="vlt-check"><input type="checkbox" checked={codeSaved} onChange={e => setCodeSaved(e.target.checked)} />{t('vaultRecoverySaved')}</label>
        <button type="button" className="vlt-primary" disabled={!codeSaved || busy} onClick={() => void finishSetup()}>{t('vaultCreate')}</button>
      </div>
    );
  } else if (!data.header) {
    body = (
      <form className="vlt-card" onSubmit={e => { e.preventDefault(); startSetup(); }}>
        <h3>{t('vaultSetupTitle')}</h3>
        <p>{t('vaultSetupHint')}</p>
        {passwordFields}
        {fingerChoice}
        <button type="submit" className="vlt-primary" disabled={busy}>{t('vaultContinue')}</button>
      </form>
    );
  } else if (!key) {
    const recovering = method === 'recovery';
    body = (
      <form className="vlt-card" onSubmit={e => { e.preventDefault(); if (recovering) resetPassphrase(); else void unlock(); }}>
        <h3><Lock />{t('vaultLocked')}</h3>
        {finger.enrolled && !recovering && (
          <button type="button" className="vlt-primary" disabled={busy} onClick={() => void openWithFinger()}><Fingerprint />{t('vaultFingerOpen')}</button>
        )}
        <input {...PRIVATE_INPUT} type={recovering ? 'text' : 'password'} className="vlt-input" value={secret} onChange={e => setSecret(e.target.value)}
          placeholder={t(recovering ? 'vaultRecoveryCode' : 'vaultPass')} aria-label={t(recovering ? 'vaultRecoveryCode' : 'vaultPass')} />
        {recovering && passwordFields}
        {!recovering && fingerChoice}
        <button type="submit" className="vlt-primary" disabled={busy || !secret}>{t(recovering ? 'vaultSetNewPass' : 'vaultUnlock')}</button>
        <button type="button" className="vlt-link" onClick={() => { setMethod(recovering ? 'passphrase' : 'recovery'); setSecret(''); }}>
          {t(recovering ? 'vaultUsePass' : 'vaultForgot')}
        </button>
      </form>
    );
  } else {
    body = (
      <>
        {data.offline && <div className="vlt-warn">{t('vaultOffline')}</div>}
        {unreadable > 0 && <div className="vlt-warn">{t('vaultUnreadable')}: {unreadable}</div>}
        <div className="vlt-tools">
          <button type="button" className="vlt-primary" disabled={data.offline} onClick={() => { setDraft({ id: null, title: '', secret: '', note: '' }); setShowDraft(false); }}><Plus />{t('vaultAdd')}</button>
          <button type="button" className="vlt-ghost" onClick={lock}><Lock />{t('vaultLock')}</button>
          {finger.enrolled && <button type="button" className="vlt-ghost" onClick={() => void turnFingerOff()}><Fingerprint />{t('vaultFingerDisable')}</button>}
          <button type="button" className="vlt-ghost" onClick={downloadBackup}><Download />{t('vaultBackup')}</button>
          <button type="button" className="vlt-ghost" disabled={data.offline} onClick={() => fileRef.current?.click()}><Upload />{t('vaultRestore')}</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={e => { void pickBackup(e.target.files?.[0]); e.target.value = ''; }} />
        </div>

        {backup && (
          <form className="vlt-card" onSubmit={e => { e.preventDefault(); void restoreBackup(); }}>
            <p>{t('vaultRestoreHint')}</p>
            <input {...PRIVATE_INPUT} type="password" className="vlt-input" value={secret} onChange={e => setSecret(e.target.value)} aria-label={t('vaultPass')} />
            <div className="vlt-row">
              <button type="submit" className="vlt-primary" disabled={busy || !secret}>{t('vaultRestore')}</button>
              <button type="button" className="vlt-ghost" onClick={() => { setBackup(null); setSecret(''); }}>{t('cancel')}</button>
            </div>
          </form>
        )}

        {draft && (
          <form className="vlt-card" onSubmit={e => { e.preventDefault(); saveDraft(); }}>
            <input {...PRIVATE_INPUT} className="vlt-input" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder={t('vaultTitleField')} aria-label={t('vaultTitleField')} />
            <textarea {...PRIVATE_INPUT} dir="ltr" rows={4} className={`vlt-input vlt-mono${showDraft ? '' : ' vlt-masked'}`} value={draft.secret} onChange={e => setDraft({ ...draft, secret: e.target.value })} placeholder={t('vaultSecretField')} aria-label={t('vaultSecretField')} />
            <button type="button" className="vlt-link" onClick={() => setShowDraft(v => !v)}>{showDraft ? <EyeOff /> : <Eye />}{t(showDraft ? 'vaultHide' : 'vaultShow')}</button>
            <textarea {...PRIVATE_INPUT} rows={2} className="vlt-input" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} placeholder={t('vaultNoteField')} aria-label={t('vaultNoteField')} />
            <div className="vlt-row">
              <button type="submit" className="vlt-primary" disabled={busy}>{t('vaultSave')}</button>
              <button type="button" className="vlt-ghost" onClick={() => setDraft(null)}>{t('cancel')}</button>
            </div>
          </form>
        )}

        <label className="vlt-search"><Search /><input {...PRIVATE_INPUT} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('vaultSearch')} aria-label={t('vaultSearch')} /></label>
        <div className="vlt-chips">
          <button type="button" className={showDeleted ? '' : 'on'} onClick={() => setShowDeleted(false)}>{t('vaultAll')} <b>{liveCount}</b></button>
          <button type="button" className={showDeleted ? 'on' : ''} onClick={() => setShowDeleted(true)}>{t('vaultDeleted')} <b>{deletedCount}</b></button>
        </div>

        {visible.length === 0 && <div className="vlt-card vlt-empty"><KeyRound /><p>{t('vaultEmpty')}</p></div>}
        {visible.map(({ id, current, older }) => (
          <article key={id} className="vlt-card vlt-entry">
            <header>
              <strong>{current.title}</strong>
              <small>{new Date(current.savedAt).toLocaleDateString(t.lang === 'ar' ? 'ar-EG' : 'en-GB')}</small>
            </header>
            <code className="vlt-code" dir="ltr">{shown === id ? current.secret : '••••••••••••'}</code>
            {current.note && <p>{current.note}</p>}
            <div className="vlt-row">
              <button type="button" className="vlt-ghost" onClick={() => setShown(shown === id ? null : id)}>{shown === id ? <EyeOff /> : <Eye />}{t(shown === id ? 'vaultHide' : 'vaultShow')}</button>
              <button type="button" className="vlt-ghost" onClick={() => void copy(current.secret)}><Copy />{t('vaultCopy')}</button>
              {showDeleted ? (
                <button type="button" className="vlt-ghost" disabled={busy || data.offline} onClick={() => void write([{ id, payload: { ...current, deleted: false, savedAt: Date.now() } }])}><RotateCcw />{t('vaultRestore')}</button>
              ) : (
                <>
                  <button type="button" className="vlt-ghost" disabled={data.offline} onClick={() => { setDraft({ id, title: current.title, secret: current.secret, note: current.note }); setShowDraft(false); window.scrollTo({ top: 0 }); }}>{t('edit')}</button>
                  <button type="button" className="vlt-ghost vlt-danger" disabled={busy || data.offline} aria-label={t('vaultDelete')}
                    onClick={() => { if (window.confirm(t('vaultDeleteConfirm'))) void write([{ id, payload: { ...current, deleted: true, savedAt: Date.now() } }]); }}><Trash2 /></button>
                </>
              )}
            </div>
            {older.length > 0 && (
              <details>
                <summary>{t('vaultOlder')} ({older.length})</summary>
                {older.map((version, i) => (
                  <div key={i} className="vlt-row vlt-version">
                    <span>{version.title} · {new Date(version.savedAt).toLocaleString(t.lang === 'ar' ? 'ar-EG' : 'en-GB')}</span>
                    <button type="button" className="vlt-ghost" onClick={() => void copy(version.secret)}><Copy />{t('vaultCopy')}</button>
                  </div>
                ))}
              </details>
            )}
          </article>
        ))}
      </>
    );
  }

  return (
    <section className="vlt" dir={t.isRTL ? 'rtl' : 'ltr'}>
      <header className="vlt-hero">
        <span><ShieldCheck /></span>
        <div>
          <h2>{t('vaultHeading')}</h2>
          <p>{t('vaultSubtitle')}</p>
        </div>
      </header>
      {body}
    </section>
  );
}
