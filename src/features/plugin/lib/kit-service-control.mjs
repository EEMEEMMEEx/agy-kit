import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_KIT_SERVICES = Object.freeze(['gateway', 'proxy']);
export const ALLOWED_KIT_ACTIONS = Object.freeze(['start', 'stop', 'restart']);

const SERVICE_SET = new Set(ALLOWED_KIT_SERVICES);
const ACTION_SET = new Set(ALLOWED_KIT_ACTIONS);
const MAX_OUTPUT_CHARS = 4096;

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));

export function validateServiceName(service) {
  const normalized = String(service || '').trim().toLowerCase();
  if (!SERVICE_SET.has(normalized)) {
    throw new Error(`Unsupported service "${service}". Use "gateway" or "proxy".`);
  }
  return normalized;
}

export function validateServiceAction(action) {
  const normalized = String(action || '').trim().toLowerCase();
  if (!ACTION_SET.has(normalized)) {
    throw new Error(`Unsupported action "${action}". Use "start", "stop", or "restart".`);
  }
  return normalized;
}

function resolveAppDataDir({ env = process.env, home = os.homedir() } = {}) {
  const fromEnv = typeof env.AGY_KIT_APP_DATA_DIR === 'string' ? env.AGY_KIT_APP_DATA_DIR.trim() : '';
  if (fromEnv && path.isAbsolute(fromEnv)) return path.normalize(fromEnv);
  return path.join(home, '.gemini', 'antigravity');
}

function resolveGatewayDataDir({ env = process.env, home = os.homedir() } = {}) {
  const fromEnv = typeof env.AGY_KIT_GATEWAY_DATA_DIR === 'string' ? env.AGY_KIT_GATEWAY_DATA_DIR.trim() : '';
  if (fromEnv && path.isAbsolute(fromEnv)) return path.normalize(fromEnv);
  return path.join(resolveAppDataDir({ env, home }), 'gateway');
}

export function resolveServiceLogPath(service, { env = process.env, home = os.homedir(), logPaths = {} } = {}) {
  const svc = validateServiceName(service);
  if (logPaths && typeof logPaths[svc] === 'string' && logPaths[svc].trim()) {
    return path.resolve(logPaths[svc].trim());
  }
  if (svc === 'gateway') {
    const logsDir = path.join(resolveGatewayDataDir({ env, home }), 'logs');
    if (fs.existsSync(logsDir)) {
      try {
        const files = fs
          .readdirSync(logsDir)
          .filter((name) => name.endsWith('.log'))
          .sort();
        if (files.length > 0) {
          return path.join(logsDir, files[files.length - 1]);
        }
      } catch {
        // Fall back to default filename below.
      }
    }
    return path.join(logsDir, 'gateway-service.log');
  }
  return path.join(resolveAppDataDir({ env, home }), '.ide-proxy', 'service.log');
}

export function readServiceLogTail(
  service,
  { lines = 40, maxBytes = 65536, env = process.env, home = os.homedir(), logPaths = {} } = {},
) {
  const svc = validateServiceName(service);
  const clampedLines = Math.min(200, Math.max(1, Number.parseInt(String(lines || 40), 10) || 40));
  const clampedBytes = Math.min(262144, Math.max(1024, Number(maxBytes) || 65536));
  const filePath = resolveServiceLogPath(svc, { env, home, logPaths });

  if (!fs.existsSync(filePath)) {
    return {
      ok: true,
      service: svc,
      path: filePath,
      exists: false,
      lines: [],
      totalReturned: 0,
    };
  }

  const stat = fs.lstatSync(filePath);
  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to read symlinked log file: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Log target is not a regular file: ${filePath}`);
  }

  const startOffset = Math.max(0, stat.size - clampedBytes);
  const bytesToRead = stat.size - startOffset;
  let text = '';
  if (bytesToRead > 0) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(bytesToRead);
      fs.readSync(fd, buf, 0, bytesToRead, startOffset);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }

  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  // Drop partial first line when we seeked into the middle of the file.
  if (startOffset > 0 && rawLines.length > 1) {
    rawLines.shift();
  }
  const tailLines = rawLines.slice(-clampedLines);
  return {
    ok: true,
    service: svc,
    path: filePath,
    exists: true,
    lines: tailLines,
    totalReturned: tailLines.length,
  };
}

function resolvePatcherScript(scriptName, { env = process.env } = {}) {
  const candidates = [];
  if (typeof env.AGY_KIT_ROOT === 'string' && env.AGY_KIT_ROOT.trim()) {
    candidates.push(path.join(env.AGY_KIT_ROOT.trim(), 'packages', 'patcher', 'scripts', scriptName));
  }
  candidates.push(path.resolve(LIB_DIR, '..', '..', 'patcher', 'scripts', scriptName));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

function runNodeScript(scriptPath, args, { env = process.env, spawnFn = spawn, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    if (!fs.existsSync(scriptPath)) {
      resolve({ ok: false, code: 1, output: '', error: `Service script not found: ${scriptPath}` });
      return;
    }
    let output = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawnFn(process.execPath, [scriptPath, ...args], {
      cwd: path.resolve(path.dirname(scriptPath), '..'),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const append = (chunk) => {
      if (output.length >= MAX_OUTPUT_CHARS) return;
      output += String(chunk || '').slice(0, MAX_OUTPUT_CHARS - output.length);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // Ignore kill failures on timeout.
      }
      finish({ ok: false, code: 124, output: output.trim(), error: 'Service command timed out' });
    }, timeoutMs);

    child.on('error', (err) => {
      finish({ ok: false, code: 1, output: output.trim(), error: err.message });
    });
    child.on('exit', (code) => {
      const exitCode = code ?? 1;
      finish({
        ok: exitCode === 0,
        code: exitCode,
        output: output.trim(),
        ...(exitCode === 0 ? {} : { error: output.trim() || `Exited with code ${exitCode}` }),
      });
    });
  });
}

export async function controlKitService({
  service,
  action,
  env = process.env,
  spawnFn = spawn,
  timeoutMs = 20000,
} = {}) {
  const svc = validateServiceName(service);
  const act = validateServiceAction(action);
  const scriptName = svc === 'gateway' ? 'gateway.mjs' : 'desktop-service.mjs';
  const scriptPath = resolvePatcherScript(scriptName, { env });

  if (act === 'restart') {
    const stopRes = await runNodeScript(scriptPath, ['stop'], { env, spawnFn, timeoutMs });
    const startRes = await runNodeScript(scriptPath, ['start'], { env, spawnFn, timeoutMs });
    return {
      ok: startRes.ok,
      service: svc,
      action: act,
      code: startRes.code,
      output: [stopRes.output, startRes.output].filter(Boolean).join('\n').slice(0, MAX_OUTPUT_CHARS),
      ...(startRes.ok ? {} : { error: startRes.error || 'Restart failed' }),
    };
  }

  const res = await runNodeScript(scriptPath, [act], { env, spawnFn, timeoutMs });
  return {
    ok: res.ok,
    service: svc,
    action: act,
    code: res.code,
    output: res.output,
    ...(res.ok ? {} : { error: res.error || `Action ${act} failed` }),
  };
}
