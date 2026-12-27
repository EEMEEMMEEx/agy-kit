#!/usr/bin/env node
/** Read-only diagnostics. Repair uses the existing transactional installer explicitly. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { preflight, REQUIRED_BUILD_FILES, resolveResources, selfTest, stateDirectory, stateHome } from './deploy.mjs';
import { formatCompatibility } from './compatibility.mjs';
import { formatLedgerEntry, readLedger } from './compatibility-ledger.mjs';
import { staticSidebarReport } from './verify-sidebar.mjs';
import { checkAutostartHealth } from './reapply.mjs';
import { assertNodeVersion, expandArgv } from './lib/cli-utils.mjs';
import {
  ADDON_SETTINGS_FILE,
  parseAddonSettings,
  validateAddonSettingsStrict,
} from '../../shared/src/addon-settings.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** Explain whether the native model picker can reach the local model catalogue. */
export function languageServerEndpointCheck(mode) {
  if (mode === 'dynamic') {
    return {
      name: 'native model picker',
      status: 'warning',
      message:
        'The recognized Windows language-server binary still targets the remote Cloud Code endpoint. Native model-list requests may bypass the local proxy. If custom models are missing from the native picker, close Antigravity and run `node scripts/deploy.mjs --patch-language-server`; this recognized endpoint patch requires local proxy port 50999.',
    };
  }
  if (mode === 'fixed') {
    return {
      name: 'native model picker',
      status: 'ok',
      message: 'The language-server endpoint is configured to use the local proxy on port 50999.',
    };
  }
  return null;
}

export async function diagnose(options = {}) {
  const checks = [];
  const add = (name, status, message, extra = {}) => checks.push({ name, status, message, ...extra });
  const dist = options.dist || path.join(root, 'dist');
  const missing = REQUIRED_BUILD_FILES.filter((name) => !fs.existsSync(path.join(dist, name)));
  add(
    'build',
    missing.length ? 'error' : 'ok',
    missing.length ? `Run npm run build; missing: ${missing.join(', ')}` : 'All required addon modules are present',
    missing.length ? { fix: 'build' } : {},
  );
  const modelsFile = options.models || path.join(os.homedir(), '.gemini', 'antigravity', 'custom_models.json');
  let savedModelNames = [];
  let modelsParsedOk = false;
  if (!fs.existsSync(modelsFile)) add('models', 'info', 'No custom model configuration yet');
  else {
    try {
      const { readModelConfig } = require(path.join(dist, 'modelStore.js'));
      const { validateCustomModel } = require(path.join(dist, 'schemaValidator.js'));
      const models = readModelConfig(modelsFile);
      const names = new Set(models.map((model) => model.name));
      savedModelNames = [...names].filter((n) => typeof n === 'string' && n.trim());
      modelsParsedOk = true;
      let invalid = 0;
      for (let i = 0; i < models.length; i++) {
        const model = models[i];
        const validation = validateCustomModel(model);
        if (!validation.valid) {
          invalid++;
          add(`model ${i + 1}`, 'error', validation.error);
        }
        const absent = (model.fallbackModels || []).filter((name) => !names.has(name));
        if (absent.length) add(`model ${i + 1} fallback`, 'warning', `${absent.length} fallback model(s) no longer exist`);
      }
      if (names.size !== models.length) add('duplicates', 'error', 'Duplicate saved model names');
      add('models', invalid ? 'error' : 'ok', `${models.length} models, ${models.filter((model) => model.enabled !== false).length} enabled, ${invalid} invalid`);
    } catch {
      add('models', 'error', 'Cannot parse/validate the model configuration. Preserve the file and check its JSON syntax.');
    }
  }
  const addonSettingsFile = options.addonSettings || path.join(path.dirname(modelsFile), ADDON_SETTINGS_FILE);
  let addonSettingsSummary = null;
  if (!fs.existsSync(addonSettingsFile)) {
    add('addon-settings', 'info', `No ${ADDON_SETTINGS_FILE} yet (optional)`);
  } else {
    try {
      const rawText = fs.readFileSync(addonSettingsFile, 'utf8');
      const lenientWarnings = [];
      const parsedSettings = parseAddonSettings(rawText, (m) => lenientWarnings.push(m));
      let rawJson = null;
      let jsonError = null;
      try {
        rawJson = JSON.parse(rawText.replace(/^\uFEFF/, ''));
      } catch (err) {
        jsonError = err instanceof Error ? err.message : String(err);
      }
      if (jsonError) {
        addonSettingsSummary = { exists: true, valid: false, warnings: lenientWarnings, errors: [{ field: 'root', message: jsonError }] };
        add('addon-settings', 'warning', `${ADDON_SETTINGS_FILE} is not valid JSON (${jsonError}); proxy uses defaults. Fix it in the Agy Kit sidebar Routing form.`);
      } else {
        const strict = validateAddonSettingsStrict(rawJson, {
          savedModelNames: modelsParsedOk ? savedModelNames : undefined,
        });
        const issues = [...lenientWarnings, ...strict.errors.map((e) => e.message)];
        const uniqueIssues = [...new Set(issues)];
        addonSettingsSummary = { exists: true, valid: strict.ok && lenientWarnings.length === 0, warnings: lenientWarnings, errors: strict.errors };
        if (uniqueIssues.length) {
          add(
            'addon-settings',
            'warning',
            `${uniqueIssues.length} issue(s) in ${ADDON_SETTINGS_FILE}: ${uniqueIssues.slice(0, 3).join('; ')}. Review in the Agy Kit sidebar Routing form.`,
          );
        } else {
          const aliasCount = Object.keys(parsedSettings.modelAliases || {}).length;
          const typeCount = Object.keys(parsedSettings.subagentTypeMap || {}).length;
          const tierCount = Object.keys(parsedSettings.subagentTierMap || {}).length;
          const hiddenCount = (parsedSettings.hiddenNativeModels || []).length;
          add(
            'addon-settings',
            'ok',
            `Valid (${aliasCount} aliases, ${typeCount} type rules, ${tierCount} tier rules, ${hiddenCount} hidden native${parsedSettings.nativeOverflowModel ? `, overflow=${parsedSettings.nativeOverflowModel}` : ''})`,
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addonSettingsSummary = { exists: true, valid: false, warnings: [], errors: [{ field: 'root', message: msg }] };
      add('addon-settings', 'warning', `Could not read ${ADDON_SETTINGS_FILE}: ${msg}`);
    }
  }
  for (const [service, endpoint] of [
    ['proxy', options.proxyUrl || 'http://127.0.0.1:50999'],
    ['gateway', options.gatewayUrl || 'http://127.0.0.1:51000'],
  ]) {
    try {
      const url = new URL(endpoint);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid service URL');
      url.pathname = '/health';
      url.search = '';
      url.hash = '';
      const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      const value = await response.json();
      if (!response.ok || !value || typeof value !== 'object') throw new Error('Unhealthy response');
      add(service, 'ok', 'Health endpoint responded');
    } catch {
      add(service, 'info', 'Not reachable. Start this optional service if you intend to use it.');
    }
  }

  const stateRoot = stateHome(options);
  const { ledger, path: ledgerFile, warning: ledgerWarning } = readLedger(stateRoot);
  if (ledgerWarning) add('compatibility-ledger', 'warning', ledgerWarning);

  let resources = options.resources || null;
  let resourcesAutoResolved = false;
  if (!resources && !options.skipResources) {
    try {
      resources = resolveResources(undefined, options.platform, options.env);
      resourcesAutoResolved = true;
    } catch {
      resources = null;
    }
  }

  let compatibility = null;
  let sidebar = null;
  let patchStatus = null;
  let languageServerBinary = null;

  if (resources) {
    try {
      const report = selfTest({ resources, stateHome: stateRoot, platform: options.platform, env: options.env });
      patchStatus = report.status;
      compatibility = report.compatibility || null;
      if (report.status === 'patched' && report.ok) {
        add('patch', 'ok', `Patch active and self-test clean for standalone ${report.version} (${resources})`);
      } else if (['updated', 'restored', 'unpatched'].includes(report.status)) {
        add(
          'patch',
          'warning',
          `Patch status is ${report.status} for standalone ${report.version}; close Antigravity and run agy-kit patch reapply`,
          { fix: 'reapply' },
        );
      } else if (report.status === 'patched' && !report.ok) {
        const failed = (report.checks || []).filter((c) => c.status === 'fail');
        const onlySidebar = failed.length > 0 && failed.every((c) => c.id === 'sidebar-menu-guard');
        const backupOk = (report.checks || []).some((c) => c.id === 'original-backup' && c.status === 'pass');
        add(
          'patch',
          'error',
          `Patch self-test failed (${failed.map((c) => c.id).join(', ') || 'unknown'})`,
          onlySidebar && backupOk ? { fix: 'reapply' } : {},
        );
      } else {
        add(
          'patch',
          'error',
          `Installation is ${report.status}; refusing automatic overwrite. Run agy-kit patch self-test for details.`,
        );
      }

      if (compatibility) {
        const compatStatus =
          compatibility.status === 'verified' ||
          compatibility.status === 'verified-local' ||
          compatibility.status === 'recognized'
            ? 'ok'
            : compatibility.status === 'failed-local'
              ? 'error'
              : 'warning';
        const localNote = compatibility.localVerdict ? ` · ledger: ${formatLedgerEntry(compatibility.localVerdict)}` : '';
        add(
          'compatibility',
          compatStatus,
          `${formatCompatibility(compatibility)}${localNote} (ledger: ${ledgerFile})`,
        );
      }

      sidebar = staticSidebarReport({ resources, stateHome: stateRoot, home: options.home });
      if (sidebar.ok) {
        add('sidebar', 'ok', `All ${sidebar.passed}/${sidebar.total} sidebar entries covered (New Conversation, Automations, Plugins, Agy Kit)`);
      } else if (!sidebar.archiveOk) {
        const fix = report.status === 'patched' && !report.ok ? 'reapply' : ['updated', 'restored', 'unpatched'].includes(report.status) ? 'reapply' : undefined;
        add(
          'sidebar',
          'warning',
          `Sidebar guard missing entries: ${(sidebar.missing || []).join(', ') || 'patch inactive'} (${sidebar.passed}/${sidebar.total})`,
          fix ? { fix } : {},
        );
      } else if (!sidebar.pluginOk) {
        add(
          'sidebar',
          'warning',
          `Agy Kit plugin/sidecar manifest missing (${sidebar.passed}/${sidebar.total} sidebar entries covered)`,
          { fix: 'plugin-install' },
        );
      }

      try {
        const info = preflight({ resources, dist, stateHome: stateRoot, platform: options.platform, env: options.env });
        add('installation', 'ok', `Runtime recognized (${info.version || 'version detected'}); patch preflight passed without changes`);
        const lsMode = info.plan?.mode || 'unknown';
        languageServerBinary = {
          mode: lsMode,
          status: lsMode === 'fixed' ? 'patched' : lsMode === 'dynamic' ? 'unpatched' : 'unrecognized',
          requiresProxyPort: 50999,
          remediateCommand: lsMode === 'dynamic' ? 'node scripts/deploy.mjs --patch-language-server' : null,
        };
        const endpointCheck = languageServerEndpointCheck(info.plan?.mode);
        if (endpointCheck) checks.push(endpointCheck);
      } catch (error) {
        add('installation', 'error', error.message);
        if (error?.code === 'INVALID_STATE') {
          const meta = stateDirectory(resources, { stateHome: stateRoot });
          const backupsDir = path.join(meta, 'backups');
          const hasBackups = fs.existsSync(backupsDir) && fs.readdirSync(backupsDir).length > 0;
          add(
            'state recovery',
            'warning',
            hasBackups
              ? `Patch manifest is unreadable at ${path.join(meta, 'state.json')}, but backup folder(s) exist in ${backupsDir}. Inspect or back up ${meta} before repairing.`
              : `Patch manifest is unreadable at ${path.join(meta, 'state.json')}. Inspect ${meta} or reinstall the official app before retrying.`,
          );
        }
      }
    } catch (error) {
      add('installation', 'error', error.message);
    }
  } else if (!options.skipResources) {
    add('installation', 'info', 'Antigravity installation not auto-detected. Pass --resources PATH to inspect it.');
  }

  let autostart = null;
  if (!options.skipAutostart) {
    autostart = checkAutostartHealth({
      stateHome: stateRoot,
      resources,
      platform: options.platform,
      env: options.env,
      home: options.home,
      startupDir: options.startupDir,
    });
    if (autostart.supported && autostart.optedIn) {
      if (autostart.status === 'ok') {
        add('autostart', 'ok', `Autostart trigger is installed and current (${autostart.path})`);
      } else {
        add(
          'autostart',
          'warning',
          `Autostart trigger is ${autostart.status}: ${autostart.reasons.join('; ')}`,
          { fix: 'autostart-reinstall' },
        );
      }
    }
  }

  return {
    healthy: !checks.some((check) => check.status === 'error'),
    resources,
    resourcesAutoResolved,
    stateHome: stateRoot,
    ledgerPath: ledgerFile,
    patchStatus,
    compatibility,
    languageServerBinary,
    autostart,
    addonSettings: addonSettingsSummary,
    sidebar: sidebar
      ? {
          ok: sidebar.ok,
          archiveOk: sidebar.archiveOk,
          pluginOk: sidebar.pluginOk,
          passed: sidebar.passed,
          total: sidebar.total,
          missing: sidebar.missing,
        }
      : null,
    ledgerEntriesCount: Object.keys(ledger.entries || {}).length,
    checks,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = {};
  const names = {
    '--resources': 'resources',
    '--models': 'models',
    '--addon-settings': 'addonSettings',
    '--proxy-url': 'proxyUrl',
    '--gateway-url': 'gatewayUrl',
    '--state-home': 'stateHome',
    '--home': 'home',
  };
  let jsonOutput = false;
  try {
    assertNodeVersion({ minMajor: 22, minMinor: 12, label: 'antigravity-add-model doctor' });
    const argv = expandArgv(process.argv.slice(2));
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === '--json') jsonOutput = true;
      else if (names[arg] && argv[i + 1]) options[names[arg]] = argv[++i];
      else throw new Error('Usage: npm run doctor -- [--json] [--resources PATH] [--state-home PATH] [--models FILE] [--proxy-url URL] [--gateway-url URL]');
    }
    const report = await diagnose(options);
    console.log(jsonOutput ? JSON.stringify(report, null, 2) : report.checks.map((check) => `[${check.status.toUpperCase()}] ${check.name}: ${check.message}`).join('\n'));
    process.exitCode = report.healthy ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
