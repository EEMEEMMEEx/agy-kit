import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateInstallation } from '../../../src/cli/migrate.mjs';
import { runCli } from '../../../src/cli/cli.mjs';

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-migrate-'));
}

function writeFile(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

test('migrate reports nothingToMigrate on a clean machine', () => {
  const home = makeTempHome();
  try {
    const res = migrateInstallation({
      home,
      env: {},
      patcherStateOverride: path.join(home, 'state-patcher'),
    });
    assert.equal(res.ok, true);
    assert.equal(res.nothingToMigrate, true);
    assert.equal(res.actions.length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('migrate upgrades standalone agy-powertools with dry-run, backup, config switch, and idempotency', () => {
  const home = makeTempHome();
  try {
    const configPath = path.join(home, '.gemini', 'config', 'config.json');
    const legacyPluginJson = path.join(home, '.gemini', 'config', 'plugins', 'agy-powertools', 'plugin.json');
    const legacySettings = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'settings.json');
    const legacyVault = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'vault', 'accounts.json');

    writeFile(
      configPath,
      JSON.stringify({
        plugins: {
          'agy-powertools': { enabled: true, version: '2.19.15' },
          'other-plugin': { enabled: true },
        },
      }),
    );
    writeFile(legacyPluginJson, JSON.stringify({ name: 'agy-powertools', version: '2.19.15' }));
    writeFile(legacySettings, JSON.stringify({ language: 'th', contextRing: true }));
    writeFile(legacyVault, JSON.stringify({ accounts: ['user@example.com'] }));

    const env = {};
    const stateDir = path.join(home, 'state-patcher');

    // Dry run must leave disk untouched
    const dry = migrateInstallation({ home, env, patcherStateOverride: stateDir, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.powertools.detected, true);
    assert.equal(dry.powertools.copied, 2);
    assert.equal(dry.powertools.configUpdated, true);
    assert.equal(fs.existsSync(path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-kit')), false);

    // Real run copies data, backs up config.json, disables legacy plugin, registers agy-kit
    const real = migrateInstallation({ home, env, patcherStateOverride: stateDir });
    assert.equal(real.ok, true);
    assert.equal(real.powertools.copied, 2);
    assert.equal(real.powertools.configUpdated, true);

    const migratedSettings = JSON.parse(
      fs.readFileSync(path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-kit', 'settings.json'), 'utf8'),
    );
    assert.equal(migratedSettings.language, 'th');
    assert.equal(fs.existsSync(path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-kit', 'backups', 'config.pre-migrate.json')), true);

    const updatedConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(updatedConfig.plugins['agy-powertools'].enabled, false);
    assert.equal(updatedConfig.plugins['agy-kit'].enabled, true);
    assert.equal(updatedConfig.plugins['other-plugin'].enabled, true);

    // Legacy files remain intact (non-destructive)
    assert.equal(fs.existsSync(legacySettings), true);

    // Second run is idempotent (0 copied, 2 skipped, configUpdated false)
    const second = migrateInstallation({ home, env, patcherStateOverride: stateDir });
    assert.equal(second.powertools.copied, 0);
    assert.equal(second.powertools.skipped, 2);
    assert.equal(second.powertools.configUpdated, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('migrate preserves standalone antigravity-add-model backups and gateway data in-place', () => {
  const home = makeTempHome();
  try {
    const stateDir = path.join(home, 'state-patcher');
    const depState = path.join(stateDir, 'deployments', 'abc123def456', 'state.json');
    const gwDb = path.join(home, '.gemini', 'antigravity', 'gateway', 'data', 'gateway.db');
    writeFile(depState, JSON.stringify({ schema: 2, version: '2.0.2' }));
    writeFile(gwDb, 'sqlite-bytes');

    const res = migrateInstallation({ home, env: {}, patcherStateOverride: stateDir });
    assert.equal(res.ok, true);
    assert.equal(res.powertools.detected, false);
    assert.equal(res.addModel.detected, true);
    assert.equal(res.addModel.preservedInPlace, true);
    assert.equal(res.addModel.deploymentCount, 1);
    assert.equal(res.addModel.gatewayFileCount, 1);
    assert.equal(fs.existsSync(depState), true);
    assert.equal(fs.existsSync(gwDb), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('agy-kit migrate CLI handles side-by-side powertools + add-model installation via --json', async () => {
  const home = makeTempHome();
  const prevAppDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR;
  delete process.env.ANTIGRAVITY_APP_DATA_DIR;
  try {
    const stateDir = path.join(home, 'state-patcher');
    writeFile(
      path.join(home, '.gemini', 'config', 'config.json'),
      JSON.stringify({ plugins: { 'agy-powertools': { enabled: true } } }),
    );
    writeFile(path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'settings.json'), '{"theme":"dark"}');
    writeFile(path.join(stateDir, 'deployments', 'deadbeef0001', 'state.json'), '{"schema":2}');

    const out = [];
    const code = await runCli(['migrate', '--json', '--home', home, '--state-dir', stateDir], {
      stdout: (m) => out.push(m),
      stderr: () => {},
    });
    assert.equal(code, 0);
    const parsed = JSON.parse(out[0]);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.powertools.detected, true);
    assert.equal(parsed.powertools.copied, 1);
    assert.equal(parsed.addModel.detected, true);
    assert.equal(parsed.addModel.preservedInPlace, true);
  } finally {
    if (prevAppDataDir === undefined) {
      delete process.env.ANTIGRAVITY_APP_DATA_DIR;
    } else {
      process.env.ANTIGRAVITY_APP_DATA_DIR = prevAppDataDir;
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
});
