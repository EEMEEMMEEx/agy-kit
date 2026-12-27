import fs from 'node:fs';
import { atomicWriteFileSync } from './fs.mjs';
import {
  CUSTOM_MODEL_SCHEMA,
  createCustomModelRecord,
  isMaskedSecret,
  redactModelRecord,
} from '../model-store.mjs';

export const plaintextCodec = Object.freeze({
  encrypt: (value) => value,
  decrypt: (value) => value,
});

function normalizeCodec(codec) {
  if (!codec) return plaintextCodec;
  const encrypt = typeof codec.encrypt === 'function' ? codec.encrypt.bind(codec) : codec.encryptString?.bind(codec);
  const decrypt = typeof codec.decrypt === 'function' ? codec.decrypt.bind(codec) : codec.decryptString?.bind(codec);
  if (typeof encrypt !== 'function' || typeof decrypt !== 'function') {
    throw new Error('SecretCodec must provide encrypt/decrypt or encryptString/decryptString');
  }
  return { encrypt, decrypt };
}

export function createFileModelStore({
  filePath,
  codec = plaintextCodec,
  atomicWrite = atomicWriteFileSync,
  schemaVersion = CUSTOM_MODEL_SCHEMA,
} = {}) {
  if (!filePath || typeof filePath !== 'string') throw new Error('filePath is required');
  const resolvedCodec = normalizeCodec(codec);

  function readRaw() {
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.models) ? parsed.models.filter((entry) => entry && typeof entry === 'object') : [];
  }

  function writeRaw(models) {
    atomicWrite(filePath, `${JSON.stringify({ schema: schemaVersion, models }, null, 2)}\n`);
  }

  function decode(entry) {
    return createCustomModelRecord({
      ...entry,
      apiKey: typeof entry.apiKey === 'string' && entry.apiKey ? resolvedCodec.decrypt(entry.apiKey) : '',
    });
  }

  function encode(record) {
    const normalized = createCustomModelRecord(record);
    return { ...normalized, apiKey: normalized.apiKey ? resolvedCodec.encrypt(normalized.apiKey) : '' };
  }

  return {
    filePath,
    read() {
      return readRaw().map(decode);
    },
    findById(id) {
      const raw = readRaw().find((entry) => entry && entry.id === id);
      return raw ? decode(raw) : null;
    },
    write(records) {
      const models = records.map(encode);
      writeRaw(models);
      return models.length;
    },
    upsert(record) {
      const models = readRaw();
      const targetId = String(record?.id || '').trim();
      const index = targetId ? models.findIndex((entry) => entry?.id === targetId) : -1;
      const existingDecoded = index >= 0 ? decode(models[index]) : null;
      const incomingKey = typeof record?.apiKey === 'string' ? record.apiKey.trim() : '';
      const resolvedKey = !incomingKey || isMaskedSecret(incomingKey) ? existingDecoded?.apiKey || '' : incomingKey;
      const resolvedHeaders = { ...(record?.customHeaders || {}) };
      if (existingDecoded?.customHeaders && typeof existingDecoded.customHeaders === 'object') {
        for (const [k, v] of Object.entries(resolvedHeaders)) {
          if (isMaskedSecret(v) && typeof existingDecoded.customHeaders[k] === 'string') {
            resolvedHeaders[k] = existingDecoded.customHeaders[k];
          }
        }
      }
      let resolvedExtensions = record?.extensions;
      if (
        Array.isArray(record?.extensions?.googleAccounts) &&
        Array.isArray(existingDecoded?.extensions?.googleAccounts)
      ) {
        const existingAccounts = existingDecoded.extensions.googleAccounts;
        resolvedExtensions = {
          ...record.extensions,
          googleAccounts: record.extensions.googleAccounts.map((acc, idx) => {
            if (!acc || typeof acc !== 'object') return acc;
            const prev =
              existingAccounts.find((e) => e && acc.email && e.email === acc.email) || existingAccounts[idx];
            if (!prev || typeof prev !== 'object') return acc;
            const next = { ...acc };
            for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
              if (isMaskedSecret(next[field]) && typeof prev[field] === 'string') {
                next[field] = prev[field];
              }
            }
            return next;
          }),
        };
      }
      const normalized = createCustomModelRecord({
        ...record,
        apiKey: resolvedKey,
        customHeaders: resolvedHeaders,
        ...(resolvedExtensions !== undefined ? { extensions: resolvedExtensions } : {}),
      });
      const encoded = encode(normalized);
      if (index >= 0) models[index] = encoded;
      else models.push(encoded);
      writeRaw(models);
      return normalized;
    },
    remove(id) {
      const models = readRaw().filter((entry) => entry?.id !== id);
      writeRaw(models);
      return models.length;
    },
    redacted(options) {
      return this.read().map((record) => redactModelRecord(record, options));
    },
  };
}
