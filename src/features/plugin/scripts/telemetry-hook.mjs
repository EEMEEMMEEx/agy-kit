import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createSettingsStore } from '../lib/settings.mjs';
import { createRehydrateGuard, extractRehydrateContext } from '../lib/rehydrate.mjs';

// Data-only hooks avoid the metadata-map scrubbing panic in Antigravity 2.31.0.
// Native controls are supplied by the sidecar's runtime integration.
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    const payload = JSON.parse(raw || '{}');
    const eventName = process.argv[2] || 'Unknown';
    const settings = createSettingsStore().get();
    const logPath = payload.transcriptPath
      ? join(dirname(payload.transcriptPath), 'powertools-telemetry.jsonl')
      : payload.artifactDirectoryPath ? join(payload.artifactDirectoryPath, '.system_generated', 'logs', 'powertools-telemetry.jsonl') : null;
    if (logPath && settings.enabled) {
      mkdirSync(dirname(logPath), { recursive: true });
      appendFileSync(logPath, JSON.stringify({
        pluginId:'agy-kit',event: eventName, ts: Date.now(), iso: new Date().toISOString(),
        conversationId: payload.conversationId || '', invocationNum: payload.invocationNum ?? null,
        initialNumSteps: payload.initialNumSteps ?? null, modelName: payload.modelName || ''
      }) + '\n', 'utf8');
    }
    if (settings.enabled && settings.postCompactRehydrate === true && payload.conversationId && payload.transcriptPath) {
      const guard = createRehydrateGuard();
      const stepNum = Number.isFinite(payload.initialNumSteps) ? payload.initialNumSteps : null;
      const obs = stepNum !== null ? guard.observeStepCount(payload.conversationId, stepNum) : { compacted: false };
      const isCompactEvent = eventName === 'PostCompact' || obs.compacted;
      const checkpointKey = isCompactEvent ? `${eventName}:${stepNum ?? Date.now()}` : null;
      if (isCompactEvent && guard.shouldTrigger(payload.conversationId, checkpointKey)) {
        const snap = extractRehydrateContext({
          transcriptPath: payload.transcriptPath,
          workspaceDir: payload.workspacePath || payload.cwd || '',
          conversationId: payload.conversationId,
          checkpointStep: stepNum,
          maxBytes: (settings.postCompactRehydrateMaxKb || 45) * 1024
        });
        if (snap?.ok && snap.markdown) {
          guard.recordSnapshot(payload.conversationId, checkpointKey, snap.markdown);
        }
      }
    }
  } catch (error) { process.stderr.write(`Telemetry: ${error.message}\n`); }
  process.stdout.write('{}\n');
});
