import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportBackup, importBackup, REDACTED_PLACEHOLDER } from '../../../src/cli/backup.mjs';
import { runCli } from '../../../src/cli/cli.mjs';
import { gatewayDataDir, kitPaths } from '../../../src/shared/src/index.mjs';

function seedHome(homeDir) {
  const kit = kitPaths({ home: homeDir, env: {} });
  const gwDir = gatewayDataDir({ home: homeDir, env: {} });
  fs.mkdirSync(kit.pluginDataDir, { recursive: true });
  fs.mkdirSync(gwDir, { recursive: true });

  fs.writeFileSync(
    path.join(kit.pluginDataDir, 'kit-config.json'),
    JSON.stringify({
      schema: 1,
      providers: [{ id: 'openai', apiKey: 'sk-test-secret-1234', models: ['gpt-4o'] }],
      pricingOverrides: { 'gpt-4o': { provider: 'openai', input: 2.5, output: 10 } },
    }),
  );
  fs.writeFileSync(
    path.join(kit.pluginDataDir, 'settings.json'),
    JSON.stringify({ language: 'th', proxyEnabled: true, token: 'tok-abc-999' }),
  );
  fs.writeFileSync(
    path.join(kit.pluginDataDir, 'ai-providers.json'),
    JSON.stringify({ providers: [{ id: 'anthropic', apiKey: 'sk-ant-secret-5678' }] }),
  );
  fs.writeFileSync(
    path.join(gwDir, 'models.json'),
    JSON.stringify({ routes: [{ id: 'custom-gpt', provider: 'openai', api_key: 'sk-gw-key-9012' }] }),
  );
  fs.writeFileSync(
    path.join(gwDir, 'pricing.json'),
    JSON.stringify({ $meta: { autoFree: true }, openai: { default: { input: 2.5, output: 10 } } }),
  );
}

test('backup export --redact masks secrets and import preserves existing local keys', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-backup-redact-'));
  try {
    const srcHome = path.join(tmpRoot, 'src-home');
    const dstHome = path.join(tmpRoot, 'dst-home');
    seedHome(srcHome);

    const outPath = path.join(tmpRoot, 'redacted.json');
    const exp = exportBackup({ outputFile: outPath, redact: true, home: srcHome, env: {} });
    assert.equal(exp.ok, true);
    assert.equal(exp.mode, 'redacted');
    assert.equal(exp.redacted, true);
    assert.equal(exp.redactedCount, 4);
    assert.ok(exp.included.includes('kit-config.json'));
    assert.ok(exp.included.includes('settings.json'));
    assert.ok(exp.included.includes('ai-providers.json'));
    assert.ok(exp.included.includes('gateway/models.json'));
    assert.ok(exp.included.includes('gateway/pricing.json'));

    const rawArchive = fs.readFileSync(outPath, 'utf8');
    assert.doesNotMatch(rawArchive, /sk-test-secret-1234|sk-ant-secret-5678|sk-gw-key-9012|tok-abc-999/);
    assert.match(rawArchive, new RegExp(REDACTED_PLACEHOLDER));

    // Seed destination with its own local secret to verify redacted import preserves it
    const dstKit = kitPaths({ home: dstHome, env: {} });
    fs.mkdirSync(dstKit.pluginDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dstKit.pluginDataDir, 'kit-config.json'),
      JSON.stringify({
        schema: 1,
        providers: [{ id: 'openai', apiKey: 'sk-local-keep-me', models: ['gpt-4o-mini'] }],
      }),
    );

    const imp = importBackup({ inputFile: outPath, home: dstHome, env: {} });
    assert.equal(imp.ok, true);
    assert.equal(imp.restored.length, 5);
    assert.equal(imp.backupsCreated.length, 1);

    const restoredKitCfg = JSON.parse(fs.readFileSync(path.join(dstKit.pluginDataDir, 'kit-config.json'), 'utf8'));
    assert.equal(restoredKitCfg.providers[0].apiKey, 'sk-local-keep-me');
    assert.deepEqual(restoredKitCfg.providers[0].models, ['gpt-4o']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('backup export/import handles kit-custom-models.json redaction and preserves local keys', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-backup-models-'));
  try {
    const srcHome = path.join(tmpRoot, 'src-home');
    const dstHome = path.join(tmpRoot, 'dst-home');
    const srcKit = kitPaths({ home: srcHome, env: {} });
    const dstKit = kitPaths({ home: dstHome, env: {} });
    fs.mkdirSync(srcKit.pluginDataDir, { recursive: true });
    fs.mkdirSync(dstKit.pluginDataDir, { recursive: true });

    fs.writeFileSync(
      path.join(srcKit.pluginDataDir, 'kit-custom-models.json'),
      JSON.stringify({
        schema: 1,
        models: [
          {
            id: 'cm_1',
            name: 'Custom GPT',
            provider: 'openai',
            apiFormat: 'openai',
            apiUrl: 'https://api.openai.com/v1/chat/completions',
            modelId: 'gpt-4o',
            apiKey: 'sk-source-custom-key-1111',
            enabled: true,
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(dstKit.pluginDataDir, 'kit-custom-models.json'),
      JSON.stringify({
        schema: 1,
        models: [
          {
            id: 'cm_1',
            name: 'Old Name',
            provider: 'openai',
            apiFormat: 'openai',
            apiUrl: 'https://api.openai.com/v1/chat/completions',
            modelId: 'gpt-4o-mini',
            apiKey: 'sk-local-custom-key-2222',
            enabled: true,
          },
        ],
      }),
    );

    const outPath = path.join(tmpRoot, 'models-redacted.json');
    const exp = exportBackup({ outputFile: outPath, redact: true, home: srcHome, env: {} });
    assert.equal(exp.ok, true);
    assert.ok(exp.included.includes('kit-custom-models.json'));
    const rawArchive = fs.readFileSync(outPath, 'utf8');
    assert.doesNotMatch(rawArchive, /sk-source-custom-key-1111/);

    const imp = importBackup({ inputFile: outPath, home: dstHome, env: {} });
    assert.equal(imp.ok, true);
    const restored = JSON.parse(fs.readFileSync(path.join(dstKit.pluginDataDir, 'kit-custom-models.json'), 'utf8'));
    assert.equal(restored.models[0].name, 'Custom GPT');
    assert.equal(restored.models[0].modelId, 'gpt-4o');
    assert.equal(restored.models[0].apiKey, 'sk-local-custom-key-2222');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('backup export --encrypt encrypts with AES-256-GCM and rejects wrong passphrase or tampering', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-backup-enc-'));
  try {
    const srcHome = path.join(tmpRoot, 'src-home');
    const dstHome = path.join(tmpRoot, 'dst-home');
    seedHome(srcHome);

    const outPath = path.join(tmpRoot, 'encrypted.json');
    assert.throws(
      () => exportBackup({ outputFile: outPath, encrypt: true, home: srcHome, env: {} }),
      /Passphrase is required/,
    );

    const exp = exportBackup({
      outputFile: outPath,
      encrypt: true,
      passphrase: 'correct horse battery staple',
      home: srcHome,
      env: {},
    });
    assert.equal(exp.ok, true);
    assert.equal(exp.mode, 'encrypted');

    const rawArchive = fs.readFileSync(outPath, 'utf8');
    assert.doesNotMatch(rawArchive, /sk-test-secret-1234|gpt-4o/);

    // Wrong passphrase fails closed
    assert.throws(
      () => importBackup({ inputFile: outPath, passphrase: 'wrong-password', home: dstHome, env: {} }),
      /Failed to decrypt backup/,
    );

    // Correct passphrase restores full secrets
    const imp = importBackup({
      inputFile: outPath,
      passphrase: 'correct horse battery staple',
      home: dstHome,
      env: {},
    });
    assert.equal(imp.ok, true);
    const dstKit = kitPaths({ home: dstHome, env: {} });
    const restoredCfg = JSON.parse(fs.readFileSync(path.join(dstKit.pluginDataDir, 'kit-config.json'), 'utf8'));
    assert.equal(restoredCfg.providers[0].apiKey, 'sk-test-secret-1234');

    // Tampered ciphertext fails closed
    const parsed = JSON.parse(rawArchive);
    parsed.ciphertext = `${parsed.ciphertext.slice(0, -4)}AAAA`;
    const tamperedPath = path.join(tmpRoot, 'tampered.json');
    fs.writeFileSync(tamperedPath, JSON.stringify(parsed));
    assert.throws(
      () =>
        importBackup({
          inputFile: tamperedPath,
          passphrase: 'correct horse battery staple',
          home: dstHome,
          env: {},
        }),
      /Failed to decrypt backup/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('backup import --dry-run does not modify disk and CLI dispatches backup export/import', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-backup-cli-'));
  try {
    const srcHome = path.join(tmpRoot, 'src-home');
    const dstHome = path.join(tmpRoot, 'dst-home');
    seedHome(srcHome);

    const outPath = path.join(tmpRoot, 'cli-backup.json');
    const out = [];
    const err = [];

    const expCode = await runCli(['backup', 'export', outPath, '--redact', '--home', srcHome, '--json'], {
      stdout: (m) => out.push(m),
      stderr: (m) => err.push(m),
    });
    assert.equal(expCode, 0, err.join('\n'));
    const expJson = JSON.parse(out.join('\n'));
    assert.equal(expJson.ok, true);
    assert.equal(expJson.mode, 'redacted');

    out.length = 0;
    const impCode = await runCli(['backup', 'import', outPath, '--dry-run', '--home', dstHome, '--json'], {
      stdout: (m) => out.push(m),
      stderr: (m) => err.push(m),
    });
    assert.equal(impCode, 0, err.join('\n'));
    const impJson = JSON.parse(out.join('\n'));
    assert.equal(impJson.dryRun, true);
    assert.equal(impJson.restored.length, 5);
    assert.equal(fs.existsSync(path.join(kitPaths({ home: dstHome, env: {} }).pluginDataDir, 'kit-config.json')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
