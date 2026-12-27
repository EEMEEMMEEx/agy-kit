import { PLUGIN_ID, assertSafeId } from '../../core/state-layout.mjs';

export const VAULT_PREFIXES = Object.freeze({
  account: `${PLUGIN_ID}-account-`,
  sshAccount: `${PLUGIN_ID}-ssh-account-`,
  secret: `${PLUGIN_ID}-secret-`,
});

export function vaultKey(kind, id) {
  const prefix = VAULT_PREFIXES[kind];
  if (!prefix) {
    const err = new Error(`INVALID_VAULT_KIND: Unknown vault kind "${kind}"`);
    err.code = 'INVALID_VAULT_KIND';
    throw err;
  }
  return `${prefix}${assertSafeId(id, 'vault id')}`;
}

export function createVaultService(adapter) {
  if (!adapter || typeof adapter.get !== 'function' || typeof adapter.put !== 'function' || typeof adapter.delete !== 'function') {
    const err = new Error('VAULT_ADAPTER_INVALID: adapter requires get, put, and delete');
    err.code = 'VAULT_ADAPTER_INVALID';
    throw err;
  }
  return {
    putSecret: (kind, id, value) => {
      const key = vaultKey(kind, id);
      adapter.put(key, String(value));
      const readback = adapter.get(key);
      if (readback !== String(value)) {
        const err = new Error(`VAULT_READBACK_FAILED: Readback mismatch for ${key}`);
        err.code = 'VAULT_READBACK_FAILED';
        throw err;
      }
      return key;
    },
    getSecret: (kind, id) => adapter.get(vaultKey(kind, id)),
    deleteSecret: (kind, id) => adapter.delete(vaultKey(kind, id)),
  };
}

export function redactAccountRecord(record) {
  if (!record || typeof record !== 'object') return null;
  return {
    id: String(record.id || ''),
    email: String(record.email || ''),
    label: String(record.label || ''),
    provider: String(record.provider || 'google'),
    hasToken: Boolean(record.accessToken || record.refreshToken || record.token || record.hasToken),
  };
}
