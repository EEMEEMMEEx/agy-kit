import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

import { mapContentsToMessages, mapTools } from '../src/features/gateway/dist/mapper.js';
import { estimateMessageTokens, estimateToolTokens } from '../src/features/gateway/dist/token-estimator.js';
import {
  buildSummarizationPrompt,
  needsCompaction,
  selectMessagesToCompact,
} from '../src/features/gateway/dist/compaction.js';
import {
  normalizeToolCall,
  normalizeToolCalls,
} from '../src/features/gateway/dist/tool-normalizer.js';
import {
  findEndpointMismatches,
  getGoEndpoint,
  getZenEndpoint,
} from '../src/features/gateway/dist/opencode-endpoints.js';
import {
  getWorkspaceContextEnvelope,
  isWorkspaceContextFile,
  wrapToolResultForContextFile,
} from '../src/features/gateway/dist/workspace-context.js';
import { OpenAICompatAdapter } from '../src/features/gateway/dist/adapters/openai.js';
import { BUILTIN_PROVIDERS, getProviderDefinition } from '../src/features/gateway/dist/provider-catalog.js';
import { parseSessionData } from '../src/features/plugin/sidecars/inspector/main.mjs';

const require = createRequire(import.meta.url);
const {
  collectToolSchemas,
  normalizeToolArgs,
  normalizeToolSchema,
} = require('../src/features/patcher/dist/proxy/translators/utils.js');
const {
  validateAnthropicEvent,
  validateCustomModels,
  validateGenerateContentResponse,
} = require('../src/features/patcher/dist/schemaValidator.js');

const ITERATIONS = {
  stream: 360,
  gateway: 1400,
  patcher: 1200,
  inspector: 90,
};

const tools = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [
  `tool_${i}`,
  {
    description: `Tool ${i} reads or updates a project resource`,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Resource path' },
        recursive: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 1000 },
      },
      required: ['path'],
    },
  },
]));

const contents = Array.from({ length: 220 }, (_, i) => {
  const prompt = `Work item ${i}: inspect the module, retain API compatibility, and explain the result. `;
  if (i % 22 === 0) {
    return {
      role: 'model',
      parts: [{
        functionCall: {
          name: `tool_${i % 18}`,
          args: { path: `src/module-${i}.ts`, recursive: true, limit: 250 },
        },
      }],
    };
  }
  if (i % 22 === 1) {
    return {
      role: 'user',
      parts: [{
        functionResponse: {
          name: `tool_${(i - 1) % 18}`,
          response: { files: [`module-${i}.ts`, `module-${i}.test.ts`], examined: 2 },
        },
      }],
    };
  }
  return {
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [
      { text: `${prompt}${'Detailed compatibility and regression notes. '.repeat(3)}` },
      ...(i % 7 === 0 ? [{ thought: true, text: 'Check ordering and preserve state.' }] : []),
    ],
  };
});

const toolGroups = [{
  functionDeclarations: Object.entries(tools).map(([name, tool]) => ({
    name,
    description: tool.description,
    parameters: tool.parameters,
  })),
}];
const mappedTools = mapTools(toolGroups);
const patcherSchema = {
  type: 'object',
  properties: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [
    `field_${i}`,
    {
      type: i % 2 ? 'STRING' : 'OBJECT',
      minLength: '3',
      properties: { nested: { type: 'NUMBER', maximum: 100 } },
      examples: [{ type: 'STRING', minLength: 'literal-data' }],
    },
  ])),
  required: ['field_0'],
};
const schemas = collectToolSchemas({ tools: toolGroups });
const customModels = Array.from({ length: 14 }, (_, i) => ({
  name: `models/custom-${i}`,
  provider: 'openai',
  apiUrl: `https://api.example-${i}.test/v1`,
  apiFormat: 'openai',
  contextWindow: 128000,
  maxOutputTokens: 8192,
  customHeaders: { 'x-profile-case': `case-${i}` },
}));

// ─── Gateway fixtures for tool-normalizer / endpoints / workspace-context ──

const toolCallsForNormalizer = Array.from({ length: 12 }, (_, i) => {
  const variants = [
    { name: 'readFile', args: { path: `/workspace/src/module-${i}.ts` } },
    { name: 'manageTask', args: { action: 'status', task: `task-${i}` } },
    { name: 'runCommand', args: { command: `echo module-${i}`, wait_ms: '100' } },
    { name: 'writeToFile', args: { file_path: `/workspace/out-${i}.ts`, content: 'x'.repeat(20), overwrite: 'true' } },
    { name: 'grepSearch', args: { path: 'src/', query: 'normalize', includes: '*.ts' } },
    { name: 'askQuestion', args: { question: 'Continue?', options: ['yes', 'no'] } },
  ];
  return variants[i % variants.length];
});

const endpointModelIds = [
  'grok-4.6', 'gpt-5.6-luna', 'minimax-m3', 'qwen3.8-flash',
  'gemini-3.8-flash', 'gpt-6-astra', 'claude-opus-5',
  'models/minimax-m2.7', 'unknown-model',
];
const endpointProviderMap = {
  default: { 'opencode-go': 'grok-4.6', zen: 'gemini-3.8-flash' },
  alias_a: { 'opencode-go': ['minimax-m3', 'gpt-5.6-luna'], zen: ['claude-opus-5', 'gpt-6-astra'] },
  alias_b: { 'opencode-go': 'unknown-model', zen: 'gemini-3.5-flash' },
};

const contextPath = 'C:/workspace/agent-context.md';
const contextFileBody = `Documentation artifact — tool discipline and formatting rules. ${'Illustrative paths and prose. '.repeat(4)}`;

const sseEvents = [];
for (let i = 0; i < 180; i++) {
  const delta = i % 17 === 0
    ? { reasoning_content: `Considering implementation detail ${i}.` }
    : { content: `Streamed response segment ${i}; preserve order and context. ` };
  const chunk = {
    id: 'chatcmpl-profile',
    choices: [{ index: 0, delta, finish_reason: null }],
    ...(i === 0 ? { session_id: 'profile-session' } : {}),
  };
  sseEvents.push(`data: ${JSON.stringify(chunk)}\n\n`);
}
sseEvents.push(
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_profile', function: { name: 'read_file', arguments: '{"path":' } }] }, finish_reason: null }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"src/index.ts"}' } }] }, finish_reason: 'tool_calls' }] })}\n\n`,
  'data: [DONE]\n\n',
);
const encodedSseChunks = [];
for (let i = 0; i < sseEvents.length; i += 5) {
  encodedSseChunks.push(new TextEncoder().encode(sseEvents.slice(i, i + 5).join('')));
}

const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'profile-key');
adapter.fetchWithRetry = async () => new Response(new ReadableStream({
  start(controller) {
    for (const chunk of encodedSseChunks) controller.enqueue(chunk);
    controller.close();
  },
}), { headers: { 'content-type': 'text/event-stream' } });

let sink = 0;
const fixtureRoot = mkdtempSync(join(tmpdir(), 'agy-profile-hotpaths-'));

try {
  const conversationId = 'profile-fixture';
  const logsDir = join(fixtureRoot, 'brain', conversationId, '.system_generated', 'logs');
  mkdirSync(logsDir, { recursive: true });
  const transcript = [];
  for (let turn = 0; turn < 300; turn++) {
    const base = turn * 3;
    transcript.push({
      step_index: base,
      type: 'USER_INPUT',
      created_at: new Date(1_700_000_000_000 + base * 1000).toISOString(),
      content: `<USER_REQUEST>Review module ${turn} and keep the existing behavior.</USER_REQUEST>`,
    });
    transcript.push({
      step_index: base + 1,
      type: 'PLANNER_RESPONSE',
      created_at: new Date(1_700_000_000_500 + base * 1000).toISOString(),
      content: `Review completed for module ${turn}; tests and edge cases checked.`,
      model: 'gemini-profile',
      input_tokens: 12000 + turn,
      output_tokens: 700 + turn,
      tool_calls: [{
        name: 'read_file',
        args: { AbsolutePath: `/workspace/src/module-${turn}.ts` },
      }],
    });
    transcript.push({
      step_index: base + 2,
      type: 'GENERIC',
      created_at: new Date(1_700_000_001_000 + base * 1000).toISOString(),
      content: `Created At: 2023-11-14T22:13:20.000Z\nCompleted At: 2023-11-14T22:13:21.000Z\n${'File content and findings. '.repeat(6)}`,
    });
  }
  writeFileSync(join(logsDir, 'transcript.jsonl'), transcript.map(row => JSON.stringify(row)).join('\n'));

  for (let i = 0; i < ITERATIONS.stream; i++) {
    let count = 0;
    for await (const chunk of adapter.stream('gpt-profile', [{ role: 'user', content: 'Summarize the request.' }])) {
      count += chunk.type === 'text' ? chunk.content.length : 1;
    }
    sink += count;
  }

  for (let i = 0; i < ITERATIONS.gateway; i++) {
    const mapped = mapContentsToMessages(contents, 'You are a careful engineering assistant.');
    const messageTokens = estimateMessageTokens(mapped.messages);
    const toolTokens = estimateToolTokens(mappedTools);
    sink += messageTokens + toolTokens;
    sink += needsCompaction('System constraints and operating instructions.', mapped.messages, mappedTools, 32000) ? 1 : 0;
    const selected = selectMessagesToCompact(mapped.messages, 3);
    sink += buildSummarizationPrompt(selected.toCompact).length;
    sink += getProviderDefinition(BUILTIN_PROVIDERS[i % Math.max(1, BUILTIN_PROVIDERS.length)]?.id || '')?.id.length || 0;

    // tool-normalizer.ts (readiness 95) — hot path called by engine.ts
    const normalizedCalls = normalizeToolCalls(toolCallsForNormalizer);
    sink += normalizedCalls.length + Object.keys(normalizedCalls[0]?.args || {}).length;
    const singleNormalized = normalizeToolCall('writeToFile', {
      file_path: `/workspace/module-${i}.ts`, content: 'x', overwrite: 'false',
    });
    sink += (singleNormalized.args.TargetFile?.length ?? 0) + (singleNormalized.fixed ? 1 : 0);

    // opencode-endpoints.ts (readiness 95)
    for (const modelId of endpointModelIds) {
      sink += getGoEndpoint(modelId).length + getZenEndpoint(modelId).length;
    }
    sink += findEndpointMismatches(endpointProviderMap).length;

    // workspace-context.ts (readiness 95)
    sink += getWorkspaceContextEnvelope(contextPath).length;
    sink += wrapToolResultForContextFile(contextPath, contextFileBody).length;
    sink += isWorkspaceContextFile(contextPath, contextPath) ? 1 : 0;
    sink += isWorkspaceContextFile(`/workspace/module-${i}.ts`, contextPath) ? 1 : 0;
  }

  for (let i = 0; i < ITERATIONS.patcher; i++) {
    const normalizedSchema = normalizeToolSchema(patcherSchema);
    const normalizedArgs = normalizeToolArgs('read_file', {
      path: `/workspace/src/module-${i}.ts`,
      extra: { iteration: i, payload: 'metadata'.repeat(12) },
    }, schemas);
    sink += Object.keys(normalizedSchema.properties).length + Object.keys(normalizedArgs).length;
    sink += validateCustomModels(customModels).valid ? 1 : 0;
    sink += validateGenerateContentResponse({
      candidates: [{ content: { role: 'model', parts: [{ text: 'profile response' }] }, finishReason: 'STOP' }],
    }).valid ? 1 : 0;
    sink += validateAnthropicEvent({ type: 'content_block_delta', index: i, delta: { text: 'segment' } }).valid ? 1 : 0;
  }

  for (let i = 0; i < ITERATIONS.inspector; i++) {
    const data = parseSessionData(conversationId, {
      includeSessions: false,
      appDataDir: fixtureRoot,
    });
    assert.equal(data.turns.length, 300);
    sink += data.turns.length + data.telemetry.stepCount;
  }

  assert.ok(sink > 0);
  console.log(`profile workloads complete: ${JSON.stringify(ITERATIONS)}, sink=${sink}`);
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
}
