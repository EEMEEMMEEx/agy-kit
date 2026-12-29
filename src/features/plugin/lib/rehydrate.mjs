// Post-Compaction Memory Rehydration (Pure Node.js ESM)
// Inspired by elvisc06/antigravity-context-viewer (MIT License)
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { atomicWriteFile, atomicWriteJson } from './atomic-fs.mjs';

export const DEFAULT_REHYDRATE_SCAN_MAX_BYTES = 2 * 1024 * 1024;
export const DEFAULT_REHYDRATE_SCAN_CHUNK_BYTES = 64 * 1024;
export const DEFAULT_REHYDRATE_MAX_LINE_BYTES = 512 * 1024;
export const DEFAULT_REHYDRATE_MAX_RECORDS = 500;
export const DEFAULT_REHYDRATE_MAX_BYTES = 45 * 1024;
export const DEFAULT_REHYDRATE_MAX_SNAPSHOTS = 30;

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|sk-proj-[A-Za-z0-9_-]{16,})\b/g,
  /\b(?:AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:xox[baprs]-[0-9A-Za-z-]{16,})\b/g,
  /(\bAuthorization\s*:\s*Bearer\s+)[^\s"'`]+/gi,
  /(\bBearer\s+)[A-Za-z0-9._~+/-]{20,}=*/gi,
  /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*[:=]\s*["']?)([^\s"',;}{]{12,})(["']?)/gi
];

export function redactSensitiveText(input) {
  let text = typeof input === 'string' ? input : String(input ?? '');
  if (!text) return '';
  text = text.replace(SECRET_PATTERNS[0], '[REDACTED_PRIVATE_KEY]');
  text = text.replace(SECRET_PATTERNS[1], '[REDACTED_API_KEY]');
  text = text.replace(SECRET_PATTERNS[2], '[REDACTED_TOKEN]');
  text = text.replace(SECRET_PATTERNS[3], '[REDACTED_AWS_KEY]');
  text = text.replace(SECRET_PATTERNS[4], '[REDACTED_SLACK_TOKEN]');
  text = text.replace(SECRET_PATTERNS[5], '$1[REDACTED]');
  text = text.replace(SECRET_PATTERNS[6], '$1[REDACTED]');
  text = text.replace(SECRET_PATTERNS[7], '$1[REDACTED]$3');
  return text;
}

function safeConversationFilename(conversationId) {
  const clean = String(conversationId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
  return clean || 'unknown';
}

function truncateUtf8(text, maxBytes) {
  const buf = Buffer.from(String(text || ''), 'utf8');
  if (buf.length <= maxBytes) return String(text || '');
  if (maxBytes <= 0) return '';
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString('utf8');
}

export function scanTranscriptJsonlBounded(transcriptPath, {
  maxBytes = DEFAULT_REHYDRATE_SCAN_MAX_BYTES,
  chunkBytes = DEFAULT_REHYDRATE_SCAN_CHUNK_BYTES,
  maxLineBytes = DEFAULT_REHYDRATE_MAX_LINE_BYTES,
  maxRecords = DEFAULT_REHYDRATE_MAX_RECORDS
} = {}) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim() || !existsSync(transcriptPath)) {
    return { records: [], truncated: false, scannedBytes: 0, totalBytes: 0 };
  }
  let fd;
  try {
    fd = openSync(transcriptPath, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) {
      return { records: [], truncated: false, scannedBytes: 0, totalBytes: 0 };
    }
    const totalBytes = stat.size;
    const boundedMax = Math.max(4096, Math.floor(Number(maxBytes) || DEFAULT_REHYDRATE_SCAN_MAX_BYTES));
    const startOffset = Math.max(0, totalBytes - boundedMax);
    const toRead = totalBytes - startOffset;
    const chunks = [];
    let offset = startOffset;
    let remaining = toRead;
    const step = Math.max(4096, Math.min(256 * 1024, Math.floor(Number(chunkBytes) || DEFAULT_REHYDRATE_SCAN_CHUNK_BYTES)));
    while (remaining > 0) {
      const len = Math.min(step, remaining);
      const buf = Buffer.allocUnsafe(len);
      const bytesRead = readSync(fd, buf, 0, len, offset);
      if (bytesRead <= 0) break;
      chunks.push(bytesRead === len ? buf : buf.subarray(0, bytesRead));
      offset += bytesRead;
      remaining -= bytesRead;
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    let lines = raw.split(/\r?\n/);
    if (startOffset > 0 && lines.length > 0) {
      lines = lines.slice(1); // Drop potentially partial leading line
    }
    const records = [];
    for (const line of lines) {
      if (!line || !line.trim()) continue;
      if (Buffer.byteLength(line, 'utf8') > maxLineBytes) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object') records.push(parsed);
      } catch {
        // Tolerate malformed/incomplete trailing JSONL lines
      }
    }
    const limit = Math.max(1, Math.floor(Number(maxRecords) || DEFAULT_REHYDRATE_MAX_RECORDS));
    const boundedRecords = records.length > limit ? records.slice(records.length - limit) : records;
    return {
      records: boundedRecords,
      truncated: startOffset > 0 || records.length > limit,
      scannedBytes: toRead,
      totalBytes
    };
  } catch {
    return { records: [], truncated: false, scannedBytes: 0, totalBytes: 0 };
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

export function collectGitWorkspaceSummary(workspaceDir, { timeoutMs = 2000 } = {}) {
  if (typeof workspaceDir !== 'string' || !workspaceDir.trim() || !existsSync(workspaceDir)) return null;
  const opts = { cwd: workspaceDir, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
  try {
    const branch = String(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], opts) || '').trim();
    const statusRaw = String(execFileSync('git', ['status', '--short'], opts) || '');
    const statusLines = statusRaw.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean).slice(0, 40);
    return { branch: branch || 'HEAD', statusLines };
  } catch {
    return null;
  }
}

function extractTextField(record) {
  if (!record || typeof record !== 'object') return '';
  if (typeof record.text === 'string') return record.text;
  if (typeof record.content === 'string') return record.content;
  if (typeof record.message === 'string') return record.message;
  if (Array.isArray(record.parts)) {
    return record.parts.map(p => (typeof p === 'string' ? p : p?.text || '')).filter(Boolean).join('\n');
  }
  if (Array.isArray(record.content)) {
    return record.content.map(p => (typeof p === 'string' ? p : p?.text || '')).filter(Boolean).join('\n');
  }
  return '';
}

function extractFilePathsFromRecord(record, outSet) {
  const candidates = [
    record?.path,
    record?.filePath,
    record?.Path,
    record?.targetFile,
    record?.args?.Path,
    record?.args?.path,
    record?.args?.TargetFile,
    record?.arguments?.Path,
    record?.arguments?.path,
    record?.input?.Path,
    record?.input?.path
  ];
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim() && cand.length <= 260) {
      outSet.add(cand.trim());
    }
  }
  if (Array.isArray(record?.args?.edits)) {
    for (const e of record.args.edits) {
      if (typeof e?.path === 'string' && e.path.trim()) outSet.add(e.path.trim());
    }
  }
}

export function extractRehydrateContext({
  transcriptPath,
  workspaceDir = '',
  conversationId = '',
  checkpointStep = null,
  maxBytes = DEFAULT_REHYDRATE_MAX_BYTES,
  maxGoals = 5,
  maxFiles = 24,
  maxErrors = 6,
  includeGit = true
} = {}) {
  const scan = scanTranscriptJsonlBounded(transcriptPath);
  const goals = [];
  const files = new Set();
  const errors = [];

  for (const rec of scan.records) {
    const role = String(rec.role || rec.type || rec.kind || '').toLowerCase();
    const text = extractTextField(rec).trim();
    extractFilePathsFromRecord(rec, files);
    if (role === 'user' || role === 'user_input' || role === 'user_message') {
      if (text) goals.push(redactSensitiveText(text).replace(/\s+/g, ' ').slice(0, 320));
    }
    if (rec.error || role.includes('error') || /\b(?:FAIL|Error:|Exception:|ENOENT|EACCES)\b/.test(text)) {
      const errMsg = typeof rec.error === 'string' ? rec.error : (rec.error?.message || text);
      if (errMsg) errors.push(redactSensitiveText(errMsg).replace(/\s+/g, ' ').slice(0, 240));
    }
  }

  const recentGoals = goals.slice(-Math.max(1, maxGoals));
  const recentFiles = [...files].slice(-Math.max(1, maxFiles));
  const recentErrors = errors.slice(-Math.max(1, maxErrors));
  const git = includeGit && workspaceDir ? collectGitWorkspaceSummary(workspaceDir) : null;

  const sections = [];
  sections.push(`# Context Rehydration Snapshot`);
  const metaParts = [
    conversationId ? `Conversation: \`${conversationId}\`` : null,
    Number.isFinite(checkpointStep) ? `Checkpoint step: ${checkpointStep}` : null,
    `Generated: ${new Date().toISOString()}`
  ].filter(Boolean);
  sections.push(metaParts.join(' | '));

  if (recentGoals.length) {
    sections.push(`\n## Recent User Goals\n${recentGoals.map(g => `- ${g}`).join('\n')}`);
  }
  if (git) {
    const gitBody = git.statusLines.length
      ? git.statusLines.map(l => `  ${redactSensitiveText(l)}`).join('\n')
      : '  (working tree clean)';
    sections.push(`\n## Workspace Git State (${basename(workspaceDir)} · \`${git.branch}\`)\n\`\`\`\n${gitBody}\n\`\`\``);
  }
  if (recentFiles.length) {
    sections.push(`\n## Recently Touched Files\n${recentFiles.map(f => `- \`${redactSensitiveText(f)}\``).join('\n')}`);
  }
  if (recentErrors.length) {
    sections.push(`\n## Recent Errors / Signals\n${recentErrors.map(e => `- ${e}`).join('\n')}`);
  }

  const budget = Math.max(2048, Math.min(64 * 1024, Math.floor(Number(maxBytes) || DEFAULT_REHYDRATE_MAX_BYTES)));
  const rawMarkdown = redactSensitiveText(sections.join('\n') + '\n');
  const truncatedByBudget = Buffer.byteLength(rawMarkdown, 'utf8') > budget;
  const suffix = '\n\n<!-- truncated to rehydration byte budget -->\n';
  const markdown = truncatedByBudget
    ? truncateUtf8(rawMarkdown, Math.max(0, budget - Buffer.byteLength(suffix, 'utf8'))) + suffix
    : rawMarkdown;

  return {
    ok: true,
    conversationId,
    checkpointStep,
    markdown,
    bytes: Buffer.byteLength(markdown, 'utf8'),
    truncated: scan.truncated || truncatedByBudget,
    stats: {
      scannedRecords: scan.records.length,
      goals: recentGoals.length,
      files: recentFiles.length,
      errors: recentErrors.length,
      hasGit: Boolean(git)
    }
  };
}

export function createRehydrateGuard(
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-kit'),
  { maxSnapshots = DEFAULT_REHYDRATE_MAX_SNAPSHOTS } = {}
) {
  const dir = join(dataDir, 'rehydrate');
  const statePath = join(dir, 'state.json');

  const loadState = () => {
    try {
      if (!existsSync(statePath)) return { conversations: {} };
      const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
      return parsed && typeof parsed.conversations === 'object' ? parsed : { conversations: {} };
    } catch {
      return { conversations: {} };
    }
  };

  const saveState = state => {
    mkdirSync(dir, { recursive: true });
    atomicWriteJson(statePath, state);
  };

  const pruneSnapshots = () => {
    try {
      const files = readdirSync(dir)
        .filter(f => f.endsWith('.md'))
        .map(f => {
          const full = join(dir, f);
          try { return { full, mtimeMs: statSync(full).mtimeMs }; } catch { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of files.slice(Math.max(1, maxSnapshots))) {
        try { unlinkSync(stale.full); } catch {}
      }
    } catch {}
  };

  return {
    dir,
    statePath,
    shouldTrigger(conversationId, checkpointKey) {
      if (!conversationId || checkpointKey == null) return false;
      const state = loadState();
      const entry = state.conversations[conversationId];
      return entry?.lastCheckpointKey !== String(checkpointKey);
    },
    observeStepCount(conversationId, stepCount) {
      if (!conversationId || !Number.isFinite(stepCount)) return { compacted: false, prevSteps: null };
      const state = loadState();
      const prev = state.conversations[conversationId] || {};
      const prevSteps = Number.isFinite(prev.lastSteps) ? prev.lastSteps : null;
      const compacted = prevSteps !== null && prevSteps >= 4 && stepCount < prevSteps;
      state.conversations[conversationId] = { ...prev, lastSteps: stepCount, updatedAt: Date.now() };
      saveState(state);
      return { compacted, prevSteps };
    },
    recordSnapshot(conversationId, checkpointKey, markdown) {
      if (!conversationId || !markdown) return null;
      mkdirSync(dir, { recursive: true });
      const filePath = join(dir, `${safeConversationFilename(conversationId)}.md`);
      atomicWriteFile(filePath, markdown);
      const state = loadState();
      const prev = state.conversations[conversationId] || {};
      state.conversations[conversationId] = {
        ...prev,
        lastCheckpointKey: checkpointKey != null ? String(checkpointKey) : prev.lastCheckpointKey || null,
        snapshotPath: filePath,
        updatedAt: Date.now()
      };
      saveState(state);
      pruneSnapshots();
      return filePath;
    },
    readSnapshot(conversationId) {
      if (!conversationId) return null;
      const filePath = join(dir, `${safeConversationFilename(conversationId)}.md`);
      if (!existsSync(filePath)) return null;
      try {
        return readFileSync(filePath, 'utf8');
      } catch {
        return null;
      }
    }
  };
}
