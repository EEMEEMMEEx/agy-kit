import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskSecret, parseInitArgs, parseYesNo, runInitWizard } from '../../../src/cli/init-wizard.mjs';
import { runCli } from '../../../src/cli/cli.mjs';
import { LEGACY_IDS } from '../../../src/core/migration/legacy-vocabulary.mjs';

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-init-'));
}

function writeFile(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

test('parseInitArgs, parseYesNo, and maskSecret handle flags and secrets safely', () => {
  const opts = parseInitArgs([
    '--yes',
    '--dry-run',
    '--json',
    '--plugin',
    '--gateway',
    '--provider',
    'OpenAI',
    '--api-key',
    'sk-test-1234567890',
  ]);
  assert.equal(opts.yes, true);
  assert.equal(opts.dryRun, true);
  assert.equal(opts.json, true);
  assert.equal(opts.modules.plugin, true);
  assert.equal(opts.modules.patch, null);
  assert.equal(opts.modules.gateway, true);
  assert.equal(opts.provider, 'openai');
  assert.equal(opts.apiKey, 'sk-test-1234567890');

  assert.equal(parseYesNo('', true), true);
  assert.equal(parseYesNo('', false), false);
  assert.equal(parseYesNo('n', true), false);
  assert.equal(parseYesNo('Y', false), true);

  assert.equal(maskSecret('sk-test-1234567890'), 'sk-t...7890');
  assert.equal(maskSecret('short'), '****');
});

test('interactive init wizard migrates legacy data, saves API keys, syncs config, and installs selected modules', async () => {
  const home = makeTempHome();
  try {
    // Seed a legacy plugin install
    writeFile(
      path.join(home, '.gemini', 'config', 'config.json'),
      JSON.stringify({ plugins: { [LEGACY_IDS.pluginId]: { enabled: true } } }),
    );
    writeFile(
      path.join(home, '.gemini', 'antigravity', 'plugin_data', LEGACY_IDS.pluginId, 'settings.json'),
      '{"theme":"dark"}',
    );

    const answers = [
      'y', // migrate legacy
      'y', // plugin
      'n', // patcher
      'y', // gateway
      '1', // OpenAI
      'sk-openai-live-secret-9999',
      'y', // add another provider
      'anthropic',
      'sk-ant-live-secret-8888',
      'n', // done adding providers
    ];
    let idx = 0;
    const stdoutLines = [];
    const installCalls = [];

    const res = await runInitWizard(['--home', home, '--state-dir', path.join(home, 'state')], {
      env: {},
      stdout: (line) => stdoutLines.push(line),
      stderr: () => {},
      ask: async () => answers[idx++] ?? '',
      runInstall: async (flags) => {
        installCalls.push(flags);
        return 0;
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.deepEqual(res.modules, { plugin: true, patch: false, gateway: true });
    assert.equal(res.migration.powertools.detected, true);
    assert.equal(res.migration.powertools.copied, 1);
    assert.equal(res.configSaved, true);
    assert.equal(res.configSync.ok, true);
    assert.equal(res.configSync.providerCount, 2);
    assert.deepEqual(installCalls, [['--plugin', '--gateway']]);

    // Verify synced plugin ai-providers.json and gateway pricing.json exist
    const pluginProviders = JSON.parse(fs.readFileSync(res.configSync.pluginProvidersPath, 'utf8'));
    assert.equal(pluginProviders.providers.length, 2);
    assert.equal(pluginProviders.providers.find((p) => p.id === 'openai').apiKey, 'sk-openai-live-secret-9999');
    assert.equal(pluginProviders.providers.find((p) => p.id === 'anthropic').apiKey, 'sk-ant-live-secret-8888');
    assert.equal(fs.existsSync(res.configSync.gatewayPricingPath), true);

    // Raw secrets must never leak to stdout
    const joinedOut = stdoutLines.join('\n');
    assert.doesNotMatch(joinedOut, /sk-openai-live-secret-9999/);
    assert.doesNotMatch(joinedOut, /sk-ant-live-secret-8888/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('agy-kit init --yes --dry-run --json works through CLI router without mutating disk or leaking secrets', async () => {
  const home = makeTempHome();
  const prevAppDataDir = process.env.AGY_KIT_APP_DATA_DIR;
  delete process.env.AGY_KIT_APP_DATA_DIR;
  try {
    const out = [];
    const code = await runCli(
      [
        'init',
        '--yes',
        '--dry-run',
        '--json',
        '--home',
        home,
        '--state-dir',
        path.join(home, 'state'),
        '--provider',
        'deepseek',
        '--api-key',
        'sk-deepseek-secret-7777',
      ],
      {
        stdout: (m) => out.push(m),
        stderr: () => {},
      },
    );

    assert.equal(code, 0);
    const raw = out.join('\n');
    assert.doesNotMatch(raw, /sk-deepseek-secret-7777/);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.configSaved, false);
    assert.equal(parsed.providersConfigured.length, 1);
    assert.equal(parsed.providersConfigured[0].id, 'deepseek');
    assert.equal(parsed.providersConfigured[0].hasApiKey, true);
    assert.equal(parsed.install.skipped, true);
    assert.equal(fs.existsSync(path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-kit', 'kit-config.json')), false);
  } finally {
    if (prevAppDataDir === undefined) delete process.env.AGY_KIT_APP_DATA_DIR;
    else process.env.AGY_KIT_APP_DATA_DIR = prevAppDataDir;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('agy-kit init rejects unknown provider cleanly', async () => {
  const home = makeTempHome();
  const errs = [];
  try {
    const res = await runInitWizard(['--yes', '--dry-run', '--home', home, '--provider', 'nonexistent-ai'], {
      env: {},
      stdout: () => {},
      stderr: (m) => errs.push(m),
    });
    assert.equal(res.ok, false);
    assert.equal(res.exitCode, 1);
    assert.match(errs.join('\n'), /Unknown provider: nonexistent-ai/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
