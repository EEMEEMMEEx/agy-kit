import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REDACTED_PLACEHOLDER,
  atomicWriteFileSync,
  gatewayDataDir,
  getKitVersion,
  isMaskedSecret,
  kitPaths,
} from '../../shared/src/index.mjs';

export const BACKUP_FORMAT = 'agy-kit-backup';
export const BACKUP_SCHEMA_VERSION = 1;
export { REDACTED_PLACEHOLDER };

const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keyLen: 32 });

const SENSITIVE_KEY_RE =
  /^(api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|authorization|x-api-key|x-goog-api-key|private[_-]?key|bearer|cookie|session[_-]?token|gateway[_-]?token)$/i;

export function resolveBackupTargets({ home = os.homedir(), platform = process.platform, env = process.env } = {}) {
  const opts = { home, platform, env };
  const kit = kitPaths(opts);
  const gwDir = gatewayDataDir(opts);
  return Object.freeze([
    { key: 'kit-config.json', filePath: path.join(kit.pluginDataDir, 'kit-config.json') },
    { key: 'settings.json', filePath: path.join(kit.pluginDataDir, 'settings.json') },
    { key: 'ai-providers.json', filePath: path.join(kit.pluginDataDir, 'ai-providers.json') },
    { key: 'kit-custom-models.json', filePath: path.join(kit.pluginDataDir, 'kit-custom-models.json') },
    { key: 'pricing.json', filePath: path.join(kit.pluginDataDir, 'pricing.json') },
    { key: 'gateway/models.json', filePath: path.join(gwDir, 'models.json') },
    { key: 'gateway/pricing.json', filePath: path.join(gwDir, 'pricing.json') },
  ]);
}

export function redactSecrets(value, stats = { count: 0 }) {
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, stats));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k) && typeof v === 'string' && v.trim() !== '' && !isMaskedSecret(v)) {
        out[k] = REDACTED_PLACEHOLDER;
        stats.count += 1;
      } else {
        out[k] = redactSecrets(v, stats);
      }
    }
    return out;
  }
  return value;
}

export function preserveLocalRedactedSecrets(incoming, existing) {
  if (isMaskedSecret(incoming) && typeof existing === 'string' && existing.trim() !== '' && !isMaskedSecret(existing)) {
    return existing;
  }
  if (Array.isArray(incoming) && Array.isArray(existing)) {
    return incoming.map((item, idx) => {
      if (item && typeof item === 'object' && typeof item.id === 'string') {
        const match = existing.find((e) => e && typeof e === 'object' && e.id === item.id);
        return match ? preserveLocalRedactedSecrets(item, match) : item;
      }
      return idx < existing.length ? preserveLocalRedactedSecrets(item, existing[idx]) : item;
    });
  }
  if (incoming && typeof incoming === 'object' && existing && typeof existing === 'object' && !Array.isArray(existing)) {
    const out = {};
    for (const [k, v] of Object.entries(incoming)) {
      out[k] = k in existing ? preserveLocalRedactedSecrets(v, existing[k]) : v;
    }
    return out;
  }
  return incoming;
}

function encryptPayload(plaintextJson, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, SCRYPT_PARAMS.keyLen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryption: {
      algorithm: 'aes-256-gcm',
      kdf: 'scrypt',
      kdfParams: { ...SCRYPT_PARAMS },
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
    },
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptPayload(envelope, passphrase) {
  const enc = envelope?.encryption;
  if (!enc || enc.algorithm !== 'aes-256-gcm' || enc.kdf !== 'scrypt') {
    throw new Error('Unsupported backup encryption format');
  }
  const salt = Buffer.from(String(enc.salt || ''), 'base64');
  const iv = Buffer.from(String(enc.iv || ''), 'base64');
  const authTag = Buffer.from(String(enc.authTag || ''), 'base64');
  const ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');
  const params = enc.kdfParams || SCRYPT_PARAMS;
  const keyLen = Number(params.keyLen) || 32;
  const key = crypto.scryptSync(passphrase, salt, keyLen, {
    N: Number(params.N) || SCRYPT_PARAMS.N,
    r: Number(params.r) || SCRYPT_PARAMS.r,
    p: Number(params.p) || SCRYPT_PARAMS.p,
  });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  } catch {
    throw new Error('Failed to decrypt backup: invalid passphrase or corrupted archive');
  }
}

function writeRestrictedFile(filePath, content) {
  atomicWriteFileSync(filePath, content);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod failures on filesystems that do not support POSIX modes.
    }
  }
}

export function defaultBackupFileName(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  return `agy-kit-backup-${stamp}.json`;
}

export function exportBackup({
  outputFile = '',
  redact = false,
  encrypt = false,
  passphrase = '',
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const resolvedPassphrase = String(passphrase || env.AGY_KIT_BACKUP_PASSPHRASE || '');
  if (encrypt && !resolvedPassphrase) {
    throw new Error('Passphrase is required for --encrypt (pass --passphrase <pw> or set AGY_KIT_BACKUP_PASSPHRASE)');
  }

  const targets = resolveBackupTargets({ home, platform, env });
  const files = {};
  const included = [];
  const missing = [];
  const stats = { count: 0 };

  for (const target of targets) {
    if (!fs.existsSync(target.filePath)) {
      missing.push(target.key);
      continue;
    }
    const raw = fs.readFileSync(target.filePath, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON in ${target.key} (${target.filePath}): ${err.message}`);
    }
    files[target.key] = redact ? redactSecrets(parsed, stats) : parsed;
    included.push(target.key);
  }

  const mode = encrypt ? 'encrypted' : redact ? 'redacted' : 'plain';
  const baseEnvelope = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kitVersion: getKitVersion(),
    exportedAt: new Date().toISOString(),
    mode,
    redacted: Boolean(redact),
    fileList: included,
  };

  const envelope = encrypt
    ? { ...baseEnvelope, ...encryptPayload(JSON.stringify(files), resolvedPassphrase) }
    : { ...baseEnvelope, files };

  const outPath = outputFile ? path.resolve(cwd, outputFile) : path.resolve(cwd, defaultBackupFileName());
  writeRestrictedFile(outPath, `${JSON.stringify(envelope, null, 2)}\n`);

  return {
    ok: true,
    outputFile: outPath,
    mode,
    redacted: Boolean(redact),
    redactedCount: stats.count,
    included,
    missing,
  };
}

export function importBackup({
  inputFile = '',
  passphrase = '',
  dryRun = false,
  overwriteRedacted = false,
  noBackup = false,
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  if (!inputFile) {
    throw new Error('Input backup file path is required');
  }
  const inPath = path.resolve(cwd, inputFile);
  if (!fs.existsSync(inPath)) {
    throw new Error(`Backup file not found: ${inPath}`);
  }

  let envelope;
  try {
    envelope = JSON.parse(fs.readFileSync(inPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid backup JSON: ${err.message}`);
  }

  if (envelope?.format !== BACKUP_FORMAT || envelope?.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error('Unrecognized or unsupported agy-kit backup format');
  }

  let files;
  if (envelope.mode === 'encrypted') {
    const resolvedPassphrase = String(passphrase || env.AGY_KIT_BACKUP_PASSPHRASE || '');
    if (!resolvedPassphrase) {
      throw new Error('Passphrase is required to import an encrypted backup (pass --passphrase <pw> or set AGY_KIT_BACKUP_PASSPHRASE)');
    }
    files = decryptPayload(envelope, resolvedPassphrase);
  } else {
    files = envelope.files;
  }

  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    throw new Error('Backup archive contains no valid files map');
  }

  const targets = resolveBackupTargets({ home, platform, env });
  const targetMap = new Map(targets.map((t) => [t.key, t.filePath]));
  const restored = [];
  const skipped = [];
  const backupsCreated = [];

  for (const [key, content] of Object.entries(files)) {
    const destPath = targetMap.get(key);
    if (!destPath) {
      skipped.push({ key, reason: 'unknown-entry' });
      continue;
    }

    let finalContent = content;
    const existed = fs.existsSync(destPath);
    if (existed && !overwriteRedacted) {
      try {
        const existingJson = JSON.parse(fs.readFileSync(destPath, 'utf8'));
        finalContent = preserveLocalRedactedSecrets(content, existingJson);
      } catch {
        // Keep incoming content if existing file is unreadable.
      }
    }

    if (!dryRun) {
      if (existed && !noBackup) {
        const bakPath = `${destPath}.bak`;
        fs.mkdirSync(path.dirname(bakPath), { recursive: true });
        fs.copyFileSync(destPath, bakPath);
        backupsCreated.push(bakPath);
      }
      writeRestrictedFile(destPath, `${JSON.stringify(finalContent, null, 2)}\n`);
    }
    restored.push({ key, path: destPath, existed });
  }

  return {
    ok: true,
    dryRun: Boolean(dryRun),
    inputFile: inPath,
    mode: envelope.mode || 'plain',
    redacted: Boolean(envelope.redacted || envelope.mode === 'redacted'),
    restored,
    skipped,
    backupsCreated,
  };
}

export function parseBackupArgs(args = []) {
  const [sub, ...rest] = args;
  const opts = {
    sub: sub || '',
    file: '',
    redact: false,
    encrypt: false,
    passphrase: '',
    dryRun: false,
    overwriteRedacted: false,
    noBackup: false,
    json: false,
    home: undefined,
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--redact') opts.redact = true;
    else if (arg === '--encrypt') opts.encrypt = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--overwrite-redacted') opts.overwriteRedacted = true;
    else if (arg === '--no-backup') opts.noBackup = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--passphrase' && rest[i + 1] !== undefined) opts.passphrase = rest[++i];
    else if (arg === '--home' && rest[i + 1] !== undefined) opts.home = rest[++i];
    else if (!arg.startsWith('-') && !opts.file) opts.file = arg;
  }
  return opts;
}
