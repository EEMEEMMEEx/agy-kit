import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStreamStallTracker,
  createWakeDetector,
  isAsyncWaitToolName,
  matchLanguageServerFreezeConsoleMessage
} from '../lib/ls-watchdog.mjs';

test('matchLanguageServerFreezeConsoleMessage identifies known LS freeze signatures', () => {
  assert.equal(
    matchLanguageServerFreezeConsoleMessage('Error: conversation_start_confirmation_timed_out after 30s')?.kind,
    'start_confirmation_timed_out'
  );
  assert.equal(
    matchLanguageServerFreezeConsoleMessage('Executor has not processed the previous input yet')?.kind,
    'executor_input_stalled'
  );
  assert.equal(
    matchLanguageServerFreezeConsoleMessage('LanguageServerService DEADLINE_EXCEEDED on rpc')?.kind,
    'ls_rpc_unresponsive'
  );
  assert.equal(matchLanguageServerFreezeConsoleMessage('normal log line'), null);
});

test('isAsyncWaitToolName exempts long waits but excludes fast CRUD operations', () => {
  assert.equal(isAsyncWaitToolName('run_command'), true);
  assert.equal(isAsyncWaitToolName('invoke_subagent'), true);
  assert.equal(isAsyncWaitToolName('schedule'), true);
  assert.equal(isAsyncWaitToolName('list_subagents'), false);
  assert.equal(isAsyncWaitToolName('manage_subagents'), false);
  assert.equal(isAsyncWaitToolName('read_file'), false);
});

test('createStreamStallTracker requires two-phase zero-growth recheck and exempts derived subtrees', () => {
  const tracker = createStreamStallTracker({ stallMs: 40000, confirmGapMs: 15000 });

  tracker.observeConversation('c1', { running: true, stepCount: 3, outputTokens: 100 }, 1000);
  assert.equal(tracker.evaluate('c1', 30000).state, 'healthy');

  // At t=45000 (44s quiet >= 40s), first check enters zero_growth_recheck (waiting)
  const firstCheck = tracker.evaluate('c1', 45000);
  assert.equal(firstCheck.state, 'waiting');
  assert.equal(firstCheck.reason, 'zero_growth_recheck');

  // At t=61000 (16s after suspect start >= 15s confirmGap), confirmed stalled
  const confirmed = tracker.evaluate('c1', 61000);
  assert.equal(confirmed.state, 'stalled');
  assert.equal(confirmed.reason, 'stream_zero_growth');

  // Derived /swarm or /boost running subagent exempts from stall
  tracker.observeConversation('c1', { running: true, stepCount: 3, outputTokens: 100, hasRunningSubagents: true }, 62000);
  const exempt = tracker.evaluate('c1', 90000);
  assert.equal(exempt.state, 'waiting');
  assert.equal(exempt.reason, 'derived_subtree_running');

  // Token growth resets timer
  tracker.observeConversation('c1', { running: true, stepCount: 4, outputTokens: 250, hasRunningSubagents: false }, 91000);
  assert.equal(tracker.evaluate('c1', 95000).state, 'healthy');
});

test('createWakeDetector detects OS suspend/resume wall-clock jumps', () => {
  const detector = createWakeDetector({ jumpThresholdMs: 25000 });
  assert.equal(detector.tick(10000).woke, false);
  assert.equal(detector.tick(14000).woke, false);
  const wake = detector.tick(50000);
  assert.equal(wake.woke, true);
  assert.equal(wake.gapMs, 36000);
  assert.equal(detector.getLastWakeAtMs(), 50000);
});
