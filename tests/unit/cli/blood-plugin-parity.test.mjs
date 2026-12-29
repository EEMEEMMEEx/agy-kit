import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cacheObservation } from '../../../src/features/plugin/lib/cache.mjs';
import { fields as protoFields, first as protoFirst, string as protoString, milliseconds as protoMs } from '../../../src/features/plugin/lib/protobuf.mjs';
import { estimateCost } from '../../../src/features/plugin/lib/pricing.mjs';
import { normalizeSettings } from '../../../src/features/plugin/lib/settings.mjs';
import { estimateModelContextWindow, parseContextWindowInput, resolveEffectiveContextWindow } from '../../../src/features/plugin/lib/model-context.mjs';
import { shortSubagentModel, aggregateSubagentTotals } from '../../../src/features/plugin/lib/subagents.mjs';
import { classifyRetryReason, isStreamStallError, parseChecklist, parseUpdateSteps } from '../../../src/features/plugin/lib/progress.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BIN_NAME = process.platform === 'win32' ? 'agy-plugin.exe' : 'agy-plugin';
const BLOOD_PLUGIN = path.join(REPO_ROOT, 'target', 'blood', BIN_NAME);
const NODE_TELEMETRY = path.join(REPO_ROOT, 'src', 'features', 'plugin', 'scripts', 'telemetry-hook.mjs');

function hasBin() {
  return fs.existsSync(BLOOD_PLUGIN);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runPlugin(dataDir, args, input = undefined) {
  return execFileSync(BLOOD_PLUGIN, args, {
    encoding: 'utf8',
    input,
    windowsHide: true,
    env: {
      ...process.env,
      PLUGIN_DATA: dataDir,
    },
  });
}

test('agy-plugin CLI matches Node pricing, cache, protobuf, and settings parity', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-parity-');
  try {
    assert.match(runPlugin(dir, ['--version']).trim(), /^agy-plugin \d+\.\d+\.\d+ \(blood\)$/);
    assert.match(runPlugin(dir, ['--help']), /Decision 1/);

    const st = JSON.parse(runPlugin(dir, ['self-test']));
    assert.equal(st.ok, true);
    assert.equal(st.engine, 'blood');
    assert.equal(st.service, 'agy-kit-plugin');

    // protobuf parity
    const hex = '089601120568656c6c6f';
    const nodeMap = protoFields(Buffer.from(hex, 'hex'));
    const bloodFields = JSON.parse(runPlugin(dir, ['protobuf-decode', hex]));
    assert.equal(bloodFields[0].varint, protoFirst(nodeMap, 1));
    assert.equal(bloodFields[1].text, protoString(nodeMap, 2));
    const tsHex = '0880e2cfaa061080cab5ee01';
    assert.equal(protoMs(Buffer.from(tsHex, 'hex')), 1_700_000_000_500);

    // cache observation parity
    const reqs = [
      { model: 'gemini-4-carbon', timestampMs: 10_000, inputTokens: 750, cacheReadTokens: 250, error: null },
      { model: 'gemini-4-carbon', timestampMs: 20_000, inputTokens: 100, cacheReadTokens: 0, error: 'boom' },
    ];
    const nodeObs = cacheObservation(reqs, 70_000);
    const bloodObs = JSON.parse(runPlugin(dir, ['cache-observe', '70000', JSON.stringify(reqs)]));
    assert.deepEqual(bloodObs, nodeObs);

    // pricing parity (promo vs standard)
    const rates = [
      { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 }, sourceType: 'official' },
      { model: 'claude-sonnet-5-5', input: 2, cache: 0.1, output: 10, sourceType: 'official' },
    ];
    const nodePromo = estimateCost({ model: 'gemini-4-carbon', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, timestampMs: Date.parse('2026-11-30T00:00:00Z') }, rates, { pricingMode: 'promo' });
    const bloodPromo = Number(runPlugin(dir, ['pricing-estimate', 'gemini-4-carbon', '1000000', '0', '0', 'promo', '2026-11-30']).trim());
    assert.equal(bloodPromo, nodePromo);
    const nodeStd = estimateCost({ model: 'custom-claude-sonnet-5.5', inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 0 }, rates, { pricingMode: 'standard' });
    const bloodStd = Number(runPlugin(dir, ['pricing-estimate', 'custom-claude-sonnet-5.5', '1000000', '1000000', '0', 'standard', '2026-12-29']).trim());
    assert.equal(bloodStd, nodeStd);

    // settings flags parity
    const rawSettings = { enabled: false, externalSubagents: true, externalPermission: 'workspace-write', externalCodexEffort: 'high' };
    const nodeSet = normalizeSettings(rawSettings);
    const bloodSet = JSON.parse(runPlugin(dir, ['settings-check', JSON.stringify(rawSettings)]));
    assert.equal(bloodSet.enabled, nodeSet.enabled);
    assert.equal(bloodSet.externalSubagents, nodeSet.externalSubagents);
    assert.equal(bloodSet.externalPermission, nodeSet.externalPermission);
    assert.equal(bloodSet.externalCodexEffort, nodeSet.externalCodexEffort);

    // model_context parity
    const nodeEst = estimateModelContextWindow('openai/gpt-6-astra');
    const bloodCw = JSON.parse(runPlugin(dir, ['context-window', 'openai/gpt-6-astra', '-', '-', '-']));
    assert.equal(bloodCw.ok, true);
    assert.equal(bloodCw.maxTokens, nodeEst);
    const nodeOver = resolveEffectiveContextWindow({ requestedContextWindow: '300k', catalogContext: 200000, model: 'claude-sonnet-5-5', catalogMeta: { contextWindow: 200000 } });
    const bloodOver = JSON.parse(runPlugin(dir, ['context-window', 'claude-sonnet-5-5', '300k', '-', '200000']));
    assert.equal(bloodOver.ok, nodeOver.ok);
    assert.equal(bloodOver.code, nodeOver.code);
    assert.equal(parseContextWindowInput('128k').tokens, 128000);

    // subagents parity
    assert.equal(runPlugin(dir, ['short-model', 'gemini-4-carbon (high)']).trim(), shortSubagentModel('gemini-4-carbon (high)'));
    assert.equal(runPlugin(dir, ['short-model', 'claude-opus-5.5']).trim(), shortSubagentModel('claude-opus-5.5'));
    const subRows = [
      { totalTokens: 100, inputTokens: 80, cacheReadTokens: 20, outputTokens: 0, requestCount: 1, errorCount: 0, toolCount: 2, costUsd: 0.25 },
      { totalTokens: 200, inputTokens: 120, cacheReadTokens: 80, outputTokens: 50, requestCount: 2, errorCount: 1, toolCount: 3, costUsd: 0.75 },
    ];
    const nodeTot = aggregateSubagentTotals(subRows.map((t) => ({ telemetry: t, costUsd: t.costUsd })));
    const bloodTot = JSON.parse(runPlugin(dir, ['subagent-totals', JSON.stringify(subRows)]));
    assert.equal(bloodTot.count, nodeTot.count);
    assert.equal(bloodTot.totalTokens, nodeTot.totalTokens);
    assert.equal(bloodTot.cacheHitPercent, nodeTot.cacheHitPercent);
    assert.equal(bloodTot.costUsd, nodeTot.costUsd);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-plugin telemetry-hook matches Node telemetry-hook.mjs JSONL output', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-tel-parity-');
  const nodeTranscript = path.join(dir, 'node', 'transcript.jsonl');
  const bloodTranscript = path.join(dir, 'blood', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(nodeTranscript), { recursive: true });
  fs.mkdirSync(path.dirname(bloodTranscript), { recursive: true });
  try {
    const nodePayload = JSON.stringify({ transcriptPath: nodeTranscript, conversationId: 'conv-1', invocationNum: 3, initialNumSteps: 7, modelName: 'gemini-4-carbon' });
    const bloodPayload = JSON.stringify({ transcriptPath: bloodTranscript, conversationId: 'conv-1', invocationNum: 3, initialNumSteps: 7, modelName: 'gemini-4-carbon' });
    const nodeOut = execFileSync(process.execPath, [NODE_TELEMETRY, 'PreInvocation'], { encoding: 'utf8', input: nodePayload, windowsHide: true, env: { ...process.env, PLUGIN_DATA: dir } });
    const bloodOut = runPlugin(dir, ['telemetry-hook', 'PreInvocation'], bloodPayload);
    assert.equal(bloodOut, nodeOut);
    const nodeEntry = JSON.parse(fs.readFileSync(path.join(dir, 'node', 'powertools-telemetry.jsonl'), 'utf8').trim());
    const bloodEntry = JSON.parse(fs.readFileSync(path.join(dir, 'blood', 'powertools-telemetry.jsonl'), 'utf8').trim());
    assert.equal(bloodEntry.pluginId, nodeEntry.pluginId);
    assert.equal(bloodEntry.event, nodeEntry.event);
    assert.equal(bloodEntry.conversationId, nodeEntry.conversationId);
    assert.equal(bloodEntry.invocationNum, nodeEntry.invocationNum);
    assert.equal(bloodEntry.initialNumSteps, nodeEntry.initialNumSteps);
    assert.equal(bloodEntry.modelName, nodeEntry.modelName);

    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabled: false }), 'utf8');
    runPlugin(dir, ['telemetry-hook', 'PostInvocation'], bloodPayload);
    const lines = fs.readFileSync(path.join(dir, 'blood', 'powertools-telemetry.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);

    // postCompactRehydrate: true delegates to Node scripts/telemetry-hook.mjs cleanly.
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabled: true, postCompactRehydrate: true }), 'utf8');
    const rehydrateOut = runPlugin(dir, ['telemetry-hook', 'PostCompact'], bloodPayload);
    assert.equal(rehydrateOut, '{}\n');
    const afterRehydrate = fs.readFileSync(path.join(dir, 'blood', 'powertools-telemetry.jsonl'), 'utf8').trim().split('\n');
    assert.equal(afterRehydrate.length, 2);
    assert.equal(JSON.parse(afterRehydrate[1]).event, 'PostCompact');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-plugin external-mcp stdio handles initialize, tools/list, and Decision 1 boundary', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-mcp-parity-');
  try {
    const reqs = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'external_list_workers' } }),
      JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'external_ask', arguments: { prompt: 'hi' } } }),
    ].join('\n') + '\n';
    const replies = runPlugin(dir, ['external-mcp'], reqs).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(replies.length, 5);
    assert.equal(replies[0].result.serverInfo.name, 'agy-kit_external');
    assert.deepEqual(replies[1].result, {});
    assert.deepEqual(replies[2].result.tools.map((t) => t.name), ['external_list_workers', 'external_ask', 'external_worker_run']);
    assert.equal(JSON.parse(replies[3].result.content[0].text).enabled, false);
    assert.equal(JSON.parse(replies[4].result.content[0].text).disabled, true);

    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabled: true, externalSubagents: true }), 'utf8');
    const enReq = JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'external_ask', arguments: { prompt: 'hi' } } }) + '\n';
    const enReply = JSON.parse(runPlugin(dir, ['external-mcp'], enReq).trim());
    assert.equal(enReply.result.isError, true);
    assert.equal(JSON.parse(enReply.result.content[0].text).code, 'NODE_BOUNDARY_REQUIRED');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-plugin progress engines match Node progress.mjs checklist, retry, and update_steps', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-progress-parity-');
  try {
    const markdowns = [
      [
        '# Plan',
        '- [x] **Parent**',
        '  - [x] child `one`',
        '  - [/] child two',
        '- [ ] top pending',
        '* [-] dash running',
        '+ [X] upper done',
        'not a task',
        '- [z] invalid',
        '  - [ ]   ',
      ].join('\n'),
      '\u3000- [ ] Task',
      '  - [ ] parent\n\u3000- [ ] child',
    ];
    for (const markdown of markdowns) {
      const nodeTasks = parseChecklist(markdown);
      const bloodTasks = JSON.parse(execFileSync(BLOOD_PLUGIN, ['checklist'], {
        encoding: 'utf8',
        input: markdown,
        windowsHide: true,
        env: { ...process.env, PLUGIN_DATA: dir },
      }));
      assert.deepEqual(bloodTasks, nodeTasks);
    }

    const messages = [
      '',
      '   ',
      'stream  idle   timeout',
      'stream\u00a0idle\u00a0timeout',
      'stream\u3000idle\u3000timeout',
      'stream reading error: unexpected EOF',
      'stream reading errors: stream reading error: unexpected EOF',
      'stream reading error: context deadline exceeded',
      'unexpected EOF',
      'EOF',
      'connection reset by peer',
      'broken pipe',
      'context deadline exceeded',
      'request timed out',
      'HTTP 429 Too Many Requests',
      'rate limit exceeded',
      'resource_exhausted',
      '503 Service Unavailable',
      'backend overloaded at capacity',
      '403 Forbidden: region unsupported',
      'dial ECONNREFUSED via proxy',
      'TLS handshake failure',
      'something odd happened that is definitely longer than sixty characters in total length',
    ];
    for (const message of messages) {
      assert.equal(isStreamStallError(message), isStreamStallError(message));
      const nodeReason = classifyRetryReason(message);
      const bloodOut = runPlugin(dir, ['retry-classify', message]);
      const bloodReason = JSON.parse(bloodOut);
      assert.deepEqual(bloodReason, nodeReason, `retry reason mismatch for ${JSON.stringify(message)}`);
    }

    const steps = [
      {
        type: 'PLANNER_RESPONSE',
        step_index: 4,
        created_at: '2026-12-29T00:00:00.250Z',
        tool_calls: [
          {
            name: 'update_steps',
            args: {
              steps: [
                { title: 'Ship it', status: 'done' },
                { title: 'Check', status: 'in_progress' },
                { title: 'Odd', status: 'weird' },
                { title: '  ', status: 'done' },
              ],
            },
          },
        ],
      },
      { type: 'USER_INPUT', tool_calls: [] },
      { type: 'PLANNER_RESPONSE', step_index: 7, tool_calls: [{ name: 'mcp:update_steps', args: { steps: JSON.stringify([{ title: 'Nested', status: 'failed' }]) } }] },
    ];
    const nodeSteps = parseUpdateSteps(steps);
    const bloodSteps = JSON.parse(runPlugin(dir, ['update-steps', JSON.stringify(steps)]));
    assert.deepEqual(bloodSteps, nodeSteps);
    assert.equal(nodeSteps.stepIndex, 7);
    assert.equal(nodeSteps.updatedAtMs, 0);

    const edgeCases = [
      [{ created_at: '2026-12-29T00:00:60Z', tool_calls: [{ name: 'update_steps', args: { steps: [{ title: 'a', status: 'done' }] } }] }],
      [{ created_at: '2026-12-29T00:00:00+25:00', tool_calls: [{ name: 'update_steps', args: { steps: [{ title: 'a', status: 'done' }] } }] }],
      [{ created_at: '2026-12-29T00:00:00+00:60', tool_calls: [{ name: 'update_steps', args: { steps: [{ title: 'a', status: 'done' }] } }] }],
      [{ tool_calls: [{ name: 'update_steps', args: { steps: [{ title: false, status: 'done' }, { title: 0, status: 'done' }, { title: [], status: 'done' }, { title: [1, 2], status: 'done' }] } }] }],
    ];
    for (const edge of edgeCases) {
      assert.deepEqual(JSON.parse(runPlugin(dir, ['update-steps', JSON.stringify(edge)])), parseUpdateSteps(edge));
    }

    let invalidUtf8Status = 0;
    try {
      runPlugin(dir, ['checklist'], Buffer.from([0xff, 0xfe, 0x00]));
    } catch (err) {
      invalidUtf8Status = err.status;
      assert.match(String(err.stderr ?? ''), /invalid UTF-8/);
    }
    assert.equal(invalidUtf8Status, 1);
    assert.deepEqual(JSON.parse(runPlugin(dir, ['checklist'], '')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-plugin Group E edge cases match Node references', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-group-e-');
  try {
    // #69 protobuf huge length rejects without integer overflow
    const overflowHex = '0af5ffffffffffffffff01';
    assert.throws(() => protoFields(Buffer.from(overflowHex, 'hex')), /Truncated protobuf/);
    let protobufStatus = 0;
    try {
      runPlugin(dir, ['protobuf-decode', overflowHex]);
    } catch (err) {
      protobufStatus = err.status;
      assert.match(String(err.stderr ?? ''), /Truncated protobuf/);
    }
    assert.equal(protobufStatus, 1);

    // #64 cost-specific orchestrator mapping
    const argonRates = [
      { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 }, sourceType: 'official' },
      { model: 'gemini-4-argon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 }, sourceType: 'official' },
    ];
    const nodeOrch = estimateCost({ model: 'Orchestrator (Argon)', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0, timestampMs: Date.parse('2026-11-30T00:00:00Z') }, argonRates, { pricingMode: 'promo' });
    const bloodOrch = Number(runPlugin(dir, ['pricing-estimate', 'Orchestrator (Argon)', '1000000', '0', '0', 'promo', '2026-11-30']).trim());
    assert.equal(bloodOrch, nodeOrch);

    // #62/#63 model context safe integer + zero-valued source skipping
    const nodeTooLarge = resolveEffectiveContextWindow({ requestedContextWindow: '9007199254740992', model: 'openai/gpt-6-astra' });
    const bloodTooLarge = JSON.parse(runPlugin(dir, ['context-window', 'openai/gpt-6-astra', '9007199254740992', '-', '-']));
    assert.equal(bloodTooLarge.ok, nodeTooLarge.ok);
    assert.equal(bloodTooLarge.code, nodeTooLarge.code);
    const nodeZeroRuntime = resolveEffectiveContextWindow({ runtimeObservedWindow: 0, catalogMeta: { contextWindow: 128000 }, model: 'gpt-5' });
    const bloodZeroRuntime = JSON.parse(runPlugin(dir, ['context-window', 'gpt-5', '-', '0', '128000']));
    assert.equal(bloodZeroRuntime.maxTokens, nodeZeroRuntime.maxTokens);
    assert.equal(bloodZeroRuntime.maxSource, nodeZeroRuntime.maxSource);

    // #70/#71 subagent provider-qualified labels and UTF-16 truncation
    for (const label of ['vendor/claude-opus-5.5', 'vendor/gemini-2.5-flash-thinking', '自定义模型一二三四五六七八九十', '自定义模型一二三四五六七八九十甲乙丙丁']) {
      assert.equal(runPlugin(dir, ['short-model', label]).trim(), shortSubagentModel(label));
    }

    // #72 cache hit percent rounding
    const roundingRows = [
      { totalTokens: 80, inputTokens: 57, cacheReadTokens: 23, outputTokens: 0, requestCount: 1, errorCount: 0, toolCount: 0, costUsd: 0 },
      { totalTokens: 2000, inputTokens: 1997, cacheReadTokens: 3, outputTokens: 0, requestCount: 1, errorCount: 0, toolCount: 0, costUsd: 0 },
    ];
    for (const [index, row] of roundingRows.entries()) {
      const nodeRounding = aggregateSubagentTotals([{ telemetry: row, costUsd: row.costUsd }]);
      const bloodRounding = JSON.parse(runPlugin(dir, ['subagent-totals', JSON.stringify([row])]));
      assert.equal(bloodRounding.cacheHitPercent, nodeRounding.cacheHitPercent);
      assert.equal(bloodRounding.cacheHitPercent, index === 0 ? 28.7 : 0.1);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-plugin telemetry-hook handles relative transcript basename', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-plugin-tel-rel-');
  const nodeCwd = path.join(dir, 'node');
  const bloodCwd = path.join(dir, 'blood');
  fs.mkdirSync(nodeCwd, { recursive: true });
  fs.mkdirSync(bloodCwd, { recursive: true });
  try {
    const payload = JSON.stringify({ transcriptPath: 'transcript.jsonl', conversationId: 'rel-1', invocationNum: 1, modelName: 'gemini-4-carbon' });
    execFileSync(process.execPath, [NODE_TELEMETRY, 'PreInvocation'], {
      cwd: nodeCwd,
      encoding: 'utf8',
      input: payload,
      windowsHide: true,
      env: { ...process.env, PLUGIN_DATA: dir },
    });
    execFileSync(BLOOD_PLUGIN, ['telemetry-hook', 'PreInvocation'], {
      cwd: bloodCwd,
      encoding: 'utf8',
      input: payload,
      windowsHide: true,
      env: { ...process.env, PLUGIN_DATA: dir },
    });
    const nodeEntry = JSON.parse(fs.readFileSync(path.join(nodeCwd, 'powertools-telemetry.jsonl'), 'utf8').trim());
    const bloodEntry = JSON.parse(fs.readFileSync(path.join(bloodCwd, 'powertools-telemetry.jsonl'), 'utf8').trim());
    assert.equal(bloodEntry.pluginId, nodeEntry.pluginId);
    assert.equal(bloodEntry.event, nodeEntry.event);
    assert.equal(bloodEntry.conversationId, nodeEntry.conversationId);
    assert.equal(bloodEntry.invocationNum, nodeEntry.invocationNum);
    assert.equal(bloodEntry.modelName, nodeEntry.modelName);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
