import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CANONICAL_RUNTIME_MARKER,
  applyPatchTransaction,
  createPatchEngine,
  createPatchRegistry,
  restorePatchTransaction,
} from '../../../src/features/patch/index.mjs';
import {
  PROVIDER_CATALOG,
  resolveUnifiedPricing,
  selectFailoverChain,
} from '../../../src/features/routing/index.mjs';
import {
  createVaultService,
  redactAccountRecord,
  vaultKey,
} from '../../../src/features/accounts/index.mjs';
import {
  createCustomModelRecord,
  redactModelRecord,
} from '../../../src/features/models/index.mjs';
import { createGatewayRuntimeContext } from '../../../src/features/gateway/index.mjs';
import { resolveStateLayout, sha256File } from '../../../src/core/index.mjs';

function makeTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('patch registry rejects overlaps/duplicates and handles deterministic supersession', () => {
  const mk = (id, extra = {}) => ({
    id,
    target: 'dist/preload.js',
    plan: (buf) => Buffer.concat([buf, Buffer.from(`\n${CANONICAL_RUNTIME_MARKER}\n`)]),
    ...extra,
  });

  assert.throws(
    () => createPatchRegistry([mk('a', { exclusiveGroup: 'preload' }), mk('b', { exclusiveGroup: 'preload' })]),
    { code: 'PATCH_DEFINITION_CONFLICT' },
  );
  assert.throws(
    () => createPatchRegistry([mk('a', { anchors: ['foo'] }), mk('b', { anchors: ['foo'] })]),
    { code: 'PATCH_DEFINITION_CONFLICT' },
  );
  assert.throws(
    () => createPatchRegistry([mk('a', { byteRanges: [{ start: 0, end: 10 }] }), mk('b', { byteRanges: [{ start: 5, end: 12 }] })]),
    { code: 'PATCH_DEFINITION_CONFLICT' },
  );

  const reg = createPatchRegistry([
    mk('old-def', { exclusiveGroup: 'preload' }),
    mk('new-def', { exclusiveGroup: 'preload', replaces: ['old-def'] }),
  ]);
  assert.deepEqual(reg.listActive().map((d) => d.id), ['new-def']);
  assert.deepEqual(reg.listSuperseded(), ['old-def']);
});

test('patch engine enforces never-patch-twice, legacy-backup rebuild, drift refusal, rollback, and restore', async () => {
  const root = makeTemp('agy-kit-patch-');
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    const targetFile = path.join(root, 'preload.js');
    fs.mkdirSync(home, { recursive: true });
    const originalText = 'export const app = true;\n';
    fs.writeFileSync(targetFile, originalText);

    const legacyToken = '/* old-compat-marker */';
    const engine = createPatchEngine([{
      id: 'runtime-v2',
      target: 'preload.js',
      exclusiveGroup: 'preload',
      plan: (buf) => Buffer.from(`${CANONICAL_RUNTIME_MARKER}\n${buf.toString('utf8')}`),
    }]);

    // 1. Apply once from clean original -> patched with exactly 1 marker.
    const first = await engine.apply({
      definitionId: 'runtime-v2',
      targetFile,
      deploymentId: 'dep-1',
      home,
      stateDirOverride: stateDir,
      hostVersion: '2.43.1',
    });
    assert.equal(first.action, 'patched');
    assert.equal(first.wrote, true);
    const patchedHash = sha256File(targetFile);

    // 2. Second apply on already-new-patched state skips with ZERO writes.
    const second = await engine.apply({
      definitionId: 'runtime-v2',
      targetFile,
      deploymentId: 'dep-1',
      home,
      stateDirOverride: stateDir,
    });
    assert.equal(second.action, 'skipped-already-patched');
    assert.equal(second.wrote, false);
    assert.equal(sha256File(targetFile), patchedHash);

    // 3. Drifted bytes are refused with zero writes.
    fs.writeFileSync(targetFile, `${originalText}// external edit\n`);
    const driftedHash = sha256File(targetFile);
    await assert.rejects(
      () => engine.apply({
        definitionId: 'runtime-v2',
        targetFile,
        deploymentId: 'dep-1',
        home,
        stateDirOverride: stateDir,
      }),
      { code: 'PATCH_DRIFT_REFUSED' },
    );
    assert.equal(sha256File(targetFile), driftedHash);

    // 4. Legacy-patched WITHOUT verified original backup is refused (zero writes).
    fs.writeFileSync(targetFile, `${legacyToken}\n${originalText}`);
    await assert.rejects(
      () => engine.apply({
        definitionId: 'runtime-v2',
        targetFile,
        deploymentId: 'dep-no-backup',
        home,
        stateDirOverride: stateDir,
        legacyMarkerDetector: (buf) => buf.toString('utf8').includes(legacyToken),
      }),
      { code: 'LEGACY_PATCH_UNVERIFIED' },
    );

    // 5. Legacy-patched WITH verified original backup rebuilds cleanly from original ONLY.
    const rebuilt = await engine.apply({
      definitionId: 'runtime-v2',
      targetFile,
      deploymentId: 'dep-1',
      home,
      stateDirOverride: stateDir,
      legacyMarkerDetector: (buf) => buf.toString('utf8').includes(legacyToken),
      forbiddenMarkers: [legacyToken],
    });
    assert.equal(rebuilt.action, 'patched');
    const rebuiltText = fs.readFileSync(targetFile, 'utf8');
    assert.equal(rebuiltText.includes(legacyToken), false);
    assert.equal(rebuiltText.split(CANONICAL_RUNTIME_MARKER).length - 1, 1);

    // 6. Failure after swap rolls back automatically to exact pre-call bytes.
    const preFailHash = sha256File(targetFile);
    fs.writeFileSync(targetFile, originalText);
    const origHash = sha256File(targetFile);
    await assert.rejects(
      () => applyPatchTransaction({
        targetFile,
        deploymentId: 'dep-rb',
        home,
        stateDirOverride: stateDir,
        definition: engine.registry.get('runtime-v2'),
        onHook: () => { throw new Error('INJECTED_POST_SWAP_FAIL'); },
      }),
      { code: 'PATCH_ROLLED_BACK' },
    );
    assert.equal(sha256File(targetFile), origHash);
    assert.notEqual(preFailHash, origHash);

    // 7. Restore brings target back to exact original bytes.
    fs.writeFileSync(targetFile, `${CANONICAL_RUNTIME_MARKER}\n${originalText}`);
    const restored = await restorePatchTransaction({
      targetFile,
      deploymentId: 'dep-1',
      home,
      stateDirOverride: stateDir,
    });
    assert.equal(restored.restored, true);
    assert.equal(fs.readFileSync(targetFile, 'utf8'), originalText);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('routing, accounts, models, and gateway share canonical contracts without legacy paths', () => {
  const root = makeTemp('agy-kit-feat-');
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(home, { recursive: true });

    // Routing
    assert.ok(PROVIDER_CATALOG.length > 0);
    const price = resolveUnifiedPricing({
      model: 'gpt-4o',
      provider: 'openai',
      overrides: { 'gpt-4o': { input: 9.9, output: 19.8 } },
    });
    assert.equal(price.input, 9.9);
    const chain = selectFailoverChain({
      providers: [
        { id: 'c', priority: 30 },
        { id: 'b', priority: 10 },
        { id: 'off', priority: 1, enabled: false },
        { id: 'a', priority: 20 },
      ],
      preferred: ['c'],
    });
    assert.deepEqual(chain.map((p) => p.id), ['c', 'b', 'a']);

    // Accounts & vault
    assert.equal(vaultKey('account', 'main'), 'agy-kit-account-main');
    const mem = new Map();
    const vault = createVaultService({
      get: (k) => (mem.has(k) ? mem.get(k) : null),
      put: (k, v) => mem.set(k, v),
      delete: (k) => mem.delete(k),
    });
    vault.putSecret('account', 'main', 'oauth-secret');
    assert.equal(vault.getSecret('account', 'main'), 'oauth-secret');
    const redactedAcct = redactAccountRecord({ id: '1', email: 'a@b.c', accessToken: 'raw-tok' });
    assert.equal(redactedAcct.hasToken, true);
    assert.equal('accessToken' in redactedAcct, false);

    // Models
    const model = createCustomModelRecord({
      id: 'm1',
      name: 'Demo Model',
      provider: 'openai',
      apiFormat: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      modelId: 'gpt-4o',
      apiKey: 'sk-test-secret-1234',
    });
    const pub = redactModelRecord(model);
    assert.notEqual(pub.apiKey, 'sk-test-secret-1234');
    assert.equal(pub.apiKey, 'sk-t...1234');

    // Gateway runtime context bound to canonical state root + unified logger
    const layout = resolveStateLayout({ home, override: stateDir });
    const gw = createGatewayRuntimeContext({ home, stateDirOverride: stateDir });
    assert.equal(gw.paths.dbPath, layout.gatewayDbPath);
    assert.equal(gw.paths.logFile, layout.logFile);
    assert.equal(gw.paths.configFile, layout.configFile);
    gw.saveGatewayConfig({ routingMode: 'priority-chain' });
    assert.deepEqual(gw.loadGatewayConfig(), { routingMode: 'priority-chain' });
    gw.logger.info('gateway.boot', 'Gateway started', { apiKey: 'sk-secret-xyz123456' });
    const logRaw = fs.readFileSync(layout.logFile, 'utf8');
    assert.equal(logRaw.includes('sk-secret-xyz123456'), false);
    assert.equal(logRaw.includes('"scope":"gateway"'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
