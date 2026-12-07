import os from 'node:os';
import { createInterface } from 'node:readline/promises';
import {
  UNIFIED_PROVIDERS,
  getKitVersion,
  getUnifiedProvider,
  readKitConfig,
  syncKitConfigToTargets,
  writeKitConfig,
} from '../../shared/src/index.mjs';
import { detectLegacyInstallations, migrateInstallation } from './migrate.mjs';

const QUICK_PROVIDER_IDS = ['openai', 'anthropic', 'google', 'openrouter', 'deepseek', 'groq', 'ollama'];

export function maskSecret(secret) {
  const s = String(secret || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

export function parseYesNo(answer, defaultValue = true) {
  const normalized = String(answer || '').trim().toLowerCase();
  if (!normalized) return defaultValue;
  if (['y', 'yes', '1', 'true'].includes(normalized)) return true;
  if (['n', 'no', '0', 'false'].includes(normalized)) return false;
  return defaultValue;
}

export function parseInitArgs(argv = []) {
  const opts = {
    yes: false,
    dryRun: false,
    json: false,
    skipMigrate: false,
    skipInstall: false,
    home: os.homedir(),
    patcherStateOverride: '',
    modules: {
      plugin: null,
      patch: null,
      gateway: null,
    },
    provider: '',
    apiKey: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--yes' || arg === '-y') opts.yes = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--skip-migrate') opts.skipMigrate = true;
    else if (arg === '--skip-install') opts.skipInstall = true;
    else if (arg === '--all') {
      opts.modules = { plugin: true, patch: true, gateway: true };
    } else if (arg === '--plugin') opts.modules.plugin = true;
    else if (arg === '--no-plugin') opts.modules.plugin = false;
    else if (arg === '--patch') opts.modules.patch = true;
    else if (arg === '--no-patch') opts.modules.patch = false;
    else if (arg === '--gateway') opts.modules.gateway = true;
    else if (arg === '--no-gateway') opts.modules.gateway = false;
    else if (arg === '--home' && argv[i + 1]) opts.home = argv[++i];
    else if (arg === '--state-dir' && argv[i + 1]) opts.patcherStateOverride = argv[++i];
    else if (arg === '--provider' && argv[i + 1]) opts.provider = String(argv[++i]).trim().toLowerCase();
    else if (arg === '--api-key' && argv[i + 1]) opts.apiKey = String(argv[++i]).trim();
  }

  return opts;
}

function buildQuickProviders() {
  const list = QUICK_PROVIDER_IDS.map((id) => getUnifiedProvider(id)).filter(Boolean);
  return list.length > 0 ? list : UNIFIED_PROVIDERS.slice(0, 7);
}

function resolveProviderSelection(input, quickProviders) {
  const raw = String(input || '').trim();
  if (!raw || raw === '0' || raw.toLowerCase() === 'skip' || raw.toLowerCase() === 'none') {
    return null;
  }
  const idx = Number.parseInt(raw, 10);
  if (Number.isInteger(idx) && idx >= 1 && idx <= quickProviders.length) {
    return quickProviders[idx - 1];
  }
  return getUnifiedProvider(raw);
}

export async function runInitWizard(
  argv = [],
  {
    stdout = console.log,
    stderr = console.error,
    env = process.env,
    platform = process.platform,
    ask = null,
    runInstall = null,
  } = {},
) {
  const opts = parseInitArgs(argv);
  const log = (msg) => {
    if (!opts.json) stdout(msg);
  };

  let rl = null;
  let promptFn = ask;
  if (!promptFn && !opts.yes) {
    if (process.stdin.isTTY) {
      rl = createInterface({ input: process.stdin, output: process.stdout });
      promptFn = async (question) => rl.question(question);
    } else {
      // Non-TTY stdin falls back safely to non-interactive defaults
      opts.yes = true;
    }
  }

  try {
    const version = getKitVersion();
    log(`agy-kit v${version} — Interactive Setup Wizard`);
    log('--------------------------------------------------');

    // 1. Detect legacy installations
    const detected = detectLegacyInstallations({
      home: opts.home,
      platform,
      env,
      patcherStateOverride: opts.patcherStateOverride,
    });
    const hasLegacy = detected.powertools.detected || detected.addModel.detected;

    let shouldMigrate = !opts.skipMigrate && hasLegacy;
    if (hasLegacy && !opts.skipMigrate) {
      const found = [];
      if (detected.powertools.detected) found.push('agy-powertools');
      if (detected.addModel.detected) found.push('antigravity-add-model');
      log(`[INFO] Legacy installation detected: ${found.join(', ')}`);
      if (!opts.yes && promptFn) {
        const ans = await promptFn('Migrate legacy installation automatically? [Y/n]: ');
        shouldMigrate = parseYesNo(ans, true);
      }
    }

    // 2. Select modules (Plugin / Patcher / Gateway)
    const explicitAny =
      opts.modules.plugin !== null || opts.modules.patch !== null || opts.modules.gateway !== null;
    const selectedModules = {
      plugin: opts.modules.plugin ?? (explicitAny ? false : true),
      patch: opts.modules.patch ?? (explicitAny ? false : true),
      gateway: opts.modules.gateway ?? false,
    };

    if (!opts.yes && promptFn && !explicitAny) {
      log('\nStep 1/3: Select modules to install');
      selectedModules.plugin = parseYesNo(
        await promptFn('  Install Antigravity Plugin & Sidecar UI? [Y/n]: '),
        true,
      );
      selectedModules.patch = parseYesNo(
        await promptFn('  Install Electron app.asar & Language Server Patcher? [Y/n]: '),
        true,
      );
      selectedModules.gateway = parseYesNo(
        await promptFn('  Setup Model Routing Gateway & Dashboard? [y/N]: '),
        false,
      );
    }

    // 3. Configure AI providers & API keys
    const configuredProviders = [];
    if (opts.provider) {
      const preset = getUnifiedProvider(opts.provider);
      if (!preset) {
        stderr(`Unknown provider: ${opts.provider}`);
        return { ok: false, exitCode: 1, error: `Unknown provider: ${opts.provider}` };
      }
      let apiKey = opts.apiKey;
      if (!apiKey && preset.keyRequired && !opts.yes && promptFn) {
        apiKey = String(await promptFn(`  API key for ${preset.label} (leave blank to skip): `)).trim();
      }
      configuredProviders.push({
        id: preset.id,
        name: preset.label,
        protocol: preset.apiFormat,
        baseUrl: preset.defaultUrl,
        ...(apiKey ? { apiKey } : {}),
      });
    } else if (!opts.yes && promptFn) {
      const quickProviders = buildQuickProviders();
      log('\nStep 2/3: Configure AI provider & API key (optional)');
      quickProviders.forEach((p, idx) => {
        const suffix = p.keyRequired ? '' : ' (no key required)';
        log(`  ${idx + 1}. ${p.label} [${p.id}]${suffix}`);
      });
      log('  0. Skip for now');

      let addMore = true;
      while (addMore) {
        const choice = await promptFn('  Choose provider number or id [0 to skip]: ');
        const preset = resolveProviderSelection(choice, quickProviders);
        if (!preset) {
          break;
        }
        let apiKey = '';
        if (preset.keyRequired) {
          apiKey = String(await promptFn(`  API key for ${preset.label} (leave blank to skip): `)).trim();
        }
        const entry = {
          id: preset.id,
          name: preset.label,
          protocol: preset.apiFormat,
          baseUrl: preset.defaultUrl,
          ...(apiKey ? { apiKey } : {}),
        };
        const existingIdx = configuredProviders.findIndex((p) => p.id === entry.id);
        if (existingIdx >= 0) configuredProviders[existingIdx] = entry;
        else configuredProviders.push(entry);

        const moreAns = await promptFn('  Add another provider? [y/N]: ');
        addMore = parseYesNo(moreAns, false);
      }
    }

    log('\nStep 3/3: Applying setup');

    // 4a. Run migration
    let migration = { skipped: true, detected: hasLegacy };
    if (shouldMigrate) {
      migration = migrateInstallation({
        home: opts.home,
        platform,
        env,
        patcherStateOverride: opts.patcherStateOverride,
        dryRun: opts.dryRun,
      });
      log(
        `  [${opts.dryRun ? 'DRY-RUN' : 'OK'}] migrate — powertools=${migration.powertools.detected}, addModel=${migration.addModel.detected}`,
      );
    } else {
      log('  [SKIP] migrate — no legacy installation to migrate');
    }

    // 4b. Save configured providers to kit-config.json
    let configSaved = false;
    if (configuredProviders.length > 0) {
      const current = readKitConfig({ home: opts.home, platform, env });
      const byId = new Map(current.providers.map((p) => [p.id, p]));
      for (const entry of configuredProviders) {
        byId.set(entry.id, { ...(byId.get(entry.id) || {}), ...entry });
      }
      if (!opts.dryRun) {
        writeKitConfig(
          {
            ...current,
            providers: Array.from(byId.values()),
          },
          { home: opts.home, platform, env },
        );
        configSaved = true;
      }
      const names = configuredProviders
        .map((p) => (p.apiKey ? `${p.id} (${maskSecret(p.apiKey)})` : p.id))
        .join(', ');
      log(`  [${opts.dryRun ? 'DRY-RUN' : 'OK'}] providers — ${names}`);
    }

    // 4c. Run config sync
    const configSync = syncKitConfigToTargets({
      home: opts.home,
      platform,
      env,
      dryRun: opts.dryRun,
    });
    log(
      `  [${opts.dryRun ? 'DRY-RUN' : 'OK'}] config sync — ${configSync.providerCount} provider(s) synced`,
    );

    // 4d. Run selected module installers
    const installFlags = [];
    if (selectedModules.plugin) installFlags.push('--plugin');
    if (selectedModules.patch) installFlags.push('--patch');
    if (selectedModules.gateway) installFlags.push('--gateway');

    let installResult = { skipped: true, flags: installFlags, exitCode: 0 };
    if (!opts.skipInstall && !opts.dryRun && installFlags.length > 0 && typeof runInstall === 'function') {
      const code = (await runInstall(installFlags, { stdout, stderr })) ?? 0;
      installResult = { skipped: false, flags: installFlags, exitCode: code };
      if (code !== 0) {
        log(`  [FAIL] install (${installFlags.join(' ')}) exited with code ${code}`);
        const failPayload = {
          ok: false,
          exitCode: code,
          dryRun: opts.dryRun,
          version,
          modules: selectedModules,
          providersConfigured: configuredProviders.map((p) => ({
            id: p.id,
            name: p.name,
            hasApiKey: Boolean(p.apiKey),
          })),
          configSaved,
          migration,
          configSync,
          install: installResult,
        };
        if (opts.json) stdout(JSON.stringify(failPayload, null, 2));
        return failPayload;
      }
      log(`  [OK] install — ${installFlags.join(' ')}`);
    } else {
      const reason = opts.dryRun
        ? 'dry-run'
        : opts.skipInstall
          ? 'skip-install'
          : installFlags.length === 0
            ? 'no modules selected'
            : 'no installer wired';
      log(`  [SKIP] install (${reason})`);
    }

    const summary = {
      ok: true,
      exitCode: 0,
      dryRun: opts.dryRun,
      version,
      modules: selectedModules,
      providersConfigured: configuredProviders.map((p) => ({
        id: p.id,
        name: p.name,
        hasApiKey: Boolean(p.apiKey),
      })),
      configSaved,
      migration,
      configSync,
      install: installResult,
    };

    if (opts.json) {
      stdout(JSON.stringify(summary, null, 2));
    } else {
      log('\n[OK] agy-kit setup complete. Run "agy-kit doctor" to verify your installation.');
    }

    return summary;
  } finally {
    if (rl) rl.close();
  }
}
