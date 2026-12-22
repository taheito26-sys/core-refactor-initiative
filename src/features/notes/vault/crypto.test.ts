import { describe, expect, it } from 'vitest';
import { createVaultKeys, exportDataKey, importDataKey, openEntry, rewrapPassphrase, sealEntry, unlockVault } from './crypto';

const payload = { title: 'Cold wallet', secret: 'abandon ability able', note: '', savedAt: 1 };

describe('secret vault encryption', () => {
  it('opens with the passphrase or the recovery code, and stores no plain text', async () => {
    const { header, recoveryCode, key } = await createVaultKeys('correct horse battery', 1000);
    const row = await sealEntry(key, 'user', 'entry', payload);
    expect(JSON.stringify([header, row])).not.toContain('abandon');

    for (const [secret, method] of [['correct horse battery', 'passphrase'], [recoveryCode.toLowerCase(), 'recovery']] as const) {
      expect(await openEntry(await unlockVault(header, secret, method), 'user', row)).toEqual(payload);
    }
    await expect(unlockVault(header, 'wrong passphrase', 'passphrase')).rejects.toBeDefined();
    await expect(openEntry(key, 'someone-else', row)).rejects.toBeDefined();
  });

  it('opens with the key kept for the fingerprint', async () => {
    const { header, key } = await createVaultKeys('correct horse battery', 1000);
    const row = await sealEntry(key, 'user', 'entry', payload);
    const restored = await importDataKey(await exportDataKey(header, 'correct horse battery'));
    expect(await openEntry(restored, 'user', row)).toEqual(payload);
  });

  it('sets a new passphrase from the recovery code and keeps the entries readable', async () => {
    const { header, recoveryCode, key } = await createVaultKeys('old passphrase!', 1000);
    const row = await sealEntry(key, 'user', 'entry', payload);
    const next = { ...header, ...(await rewrapPassphrase(header, recoveryCode, 'new passphrase!')) };
    expect(await openEntry(await unlockVault(next, 'new passphrase!', 'passphrase'), 'user', row)).toEqual(payload);
    await expect(unlockVault(next, 'old passphrase!', 'passphrase')).rejects.toBeDefined();
  });
});
