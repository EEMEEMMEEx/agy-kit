// Language Server Silent-Hang Watchdog & Sleep/Wake Detector (Pure Node.js ESM)
// Inspired by elvisc06/antigravity-context-viewer (MIT License)

export const LS_WATCHDOG_DEFAULT_STALL_MS = 45000;
export const LS_WATCHDOG_CONFIRM_GAP_MS = 15000;
export const LS_WATCHDOG_GENERATING_CEILING_MS = 120000;
export const CDP_WAKE_JUMP_THRESHOLD_MS = 25000;

const COMMAND_TOOL_RE =
  /(?:^|[_.:/-])(?:run_command|execute_command|exec_command|command_status|send_command_input|fast_run_checks|run_checks|run_shell|execute_shell|shell_exec|shell_command|run_terminal_command|terminal_exec|terminal_command|run_powershell|bash_exec|bash)(?:$|[_.:/-])|(?:^|[^a-z])(?:runCommand|executeCommand|commandStatus)(?:$|[^a-z])/i;

const ASYNC_WAIT_TOOL_RE =
  /(?:^|[_.:/-])(?:invoke_subagent|run_workflow|sleep|browser_subagent|subagent|spawn_subagent|wait_for_subagent|wait_for_task|swarm_wait|wait_for_swarm|await_swarm|wait_for_message|await_message)(?:$|[_.:/-])|(?:^|[^a-z])(?:invokeSubagent|runWorkflow|browserSubagent|swarmWait)(?:$|[^a-z])/i;

const ASYNC_CRUD_EXCLUDE_RE =
  /(?:^|[_.:/-])(?:get|list|delete|cancel|remove|read|update|edit|describe|show|check|manage|kill|stop|status|post|send|create|define|register|configure|inspect)_?(?:subagent|swarm|board|message)s?(?:$|[_.:/-])|(?:^|[_.:/-])(?:subagent|swarm)_?(?:status|list|get|cancel|kill|create|delete|manage|post|read|define|register|configure|inspect)(?:$|[_.:/-])/i;

const SCHEDULE_WAIT_TOOL_RE =
  /^(?:schedule|mcp_[a-z0-9_-]+_schedule|create_schedule|schedule_(?:timer|wait|task|job|cron)|set_timer)$/i;

const SCHEDULE_CRUD_RE =
  /(?:^|[_.:/-])(?:get|list|delete|cancel|remove|read|update|edit|describe|show|check|manage)_?schedule(?:s)?(?:$|[_.:/-])/i;

export function isAsyncWaitToolName(rawName) {
  const name = String(rawName || '').trim().slice(0, 128);
  if (!name) return false;
  if (SCHEDULE_CRUD_RE.test(name)) return false;
  if (ASYNC_CRUD_EXCLUDE_RE.test(name)) return false;
  return COMMAND_TOOL_RE.test(name) || ASYNC_WAIT_TOOL_RE.test(name) || SCHEDULE_WAIT_TOOL_RE.test(name);
}

export function matchLanguageServerFreezeConsoleMessage(rawMessage) {
  const msg = String(rawMessage || '');
  if (!msg) return null;
  const excerpt = msg.replace(/\s+/g, ' ').trim().slice(0, 220);

  if (/conversation_start_confirmation_timed_out/i.test(msg)) {
    return {
      kind: 'start_confirmation_timed_out',
      matchedPattern: 'conversation_start_confirmation_timed_out',
      excerpt
    };
  }
  if (/(?:timed out waiting for conversation start|StartCascade\b[^\n]{0,160}(?:deadline_exceeded|timed?\s*out|unresponsive))/i.test(msg)) {
    return {
      kind: 'start_confirmation_timed_out',
      matchedPattern: 'start_cascade_timed_out',
      excerpt
    };
  }
  if (/executor has not processed the previous input yet/i.test(msg)) {
    return {
      kind: 'executor_input_stalled',
      matchedPattern: 'executor_input_stalled',
      excerpt
    };
  }
  if (/(?:SendUserCascadeMessage\b[^\n]{0,160}(?:failed_precondition|deadline_exceeded|timed?\s*out)|cascade\s+executor[^\n]{0,120}(?:stalled|deadlocked|not accepting input))/i.test(msg)) {
    return {
      kind: 'executor_input_stalled',
      matchedPattern: 'send_user_cascade_stalled',
      excerpt
    };
  }
  if (/(?:LanguageServerService\b[^\n]{0,160}(?:DEADLINE_EXCEEDED|ECONNREFUSED|socket hang up|upstream request timeout)|language[\s_-]*server(?:\.exe)?[^\n]{0,120}(?:heartbeat timed?\s*out|ipc channel closed|exited unexpectedly))/i.test(msg)) {
    return {
      kind: 'ls_rpc_unresponsive',
      matchedPattern: 'ls_rpc_console_unresponsive',
      excerpt
    };
  }
  return null;
}

export function createWakeDetector({ jumpThresholdMs = CDP_WAKE_JUMP_THRESHOLD_MS, nowFn = Date.now } = {}) {
  const threshold = Math.max(5000, Math.floor(Number(jumpThresholdMs) || CDP_WAKE_JUMP_THRESHOLD_MS));
  let lastTickMs = null;
  let lastWakeAtMs = null;

  return {
    tick(nowMs = nowFn()) {
      const current = Number.isFinite(nowMs) ? nowMs : nowFn();
      if (lastTickMs === null) {
        lastTickMs = current;
        return { woke: false, gapMs: 0, lastWakeAtMs };
      }
      const gapMs = current - lastTickMs;
      lastTickMs = current;
      if (gapMs > threshold) {
        lastWakeAtMs = current;
        return { woke: true, gapMs, lastWakeAtMs };
      }
      return { woke: false, gapMs, lastWakeAtMs };
    },
    getLastWakeAtMs() {
      return lastWakeAtMs;
    },
    reset(nowMs = null) {
      lastTickMs = Number.isFinite(nowMs) ? nowMs : null;
      lastWakeAtMs = null;
    }
  };
}

export function createStreamStallTracker({
  stallMs = LS_WATCHDOG_DEFAULT_STALL_MS,
  confirmGapMs = LS_WATCHDOG_CONFIRM_GAP_MS,
  generatingCeilingMs = LS_WATCHDOG_GENERATING_CEILING_MS,
  consoleTtlMs = 90000
} = {}) {
  const conversations = new Map();
  let lastConsoleFreeze = null;

  const resolveStallMs = override => Math.max(15000, Math.floor(Number(override ?? stallMs) || LS_WATCHDOG_DEFAULT_STALL_MS));

  return {
    recordConsoleMessage(rawMessage, nowMs = Date.now()) {
      const matched = matchLanguageServerFreezeConsoleMessage(rawMessage);
      if (!matched) return null;
      lastConsoleFreeze = { ...matched, atMs: nowMs };
      return lastConsoleFreeze;
    },

    observeConversation(conversationId, snapshot = {}, nowMs = Date.now()) {
      if (!conversationId) return null;
      const running = Boolean(snapshot.running);
      const stepCount = Number.isFinite(Number(snapshot.stepCount)) ? Number(snapshot.stepCount) : 0;
      const outputTokens = Number.isFinite(Number(snapshot.outputTokens)) ? Number(snapshot.outputTokens) : 0;
      const activeToolName = typeof snapshot.activeToolName === 'string' ? snapshot.activeToolName.trim() : '';
      const hasRunningSubagents = Boolean(snapshot.hasRunningSubagents);

      if (!running) {
        conversations.delete(conversationId);
        return null;
      }

      const prev = conversations.get(conversationId);
      if (!prev) {
        const entry = {
          conversationId,
          stepCount,
          outputTokens,
          activeToolName,
          hasRunningSubagents,
          startedAtMs: nowMs,
          lastGrowthAtMs: nowMs,
          suspectSinceMs: null
        };
        conversations.set(conversationId, entry);
        return entry;
      }

      const grew = stepCount > prev.stepCount || outputTokens > prev.outputTokens;
      if (grew) {
        prev.stepCount = stepCount;
        prev.outputTokens = outputTokens;
        prev.lastGrowthAtMs = nowMs;
        prev.suspectSinceMs = null;
      }
      prev.activeToolName = activeToolName;
      prev.hasRunningSubagents = hasRunningSubagents;
      return prev;
    },

    evaluate(conversationId = '', nowMs = Date.now(), { stallMsOverride } = {}) {
      const activeConsole = lastConsoleFreeze && (nowMs - lastConsoleFreeze.atMs) <= consoleTtlMs ? lastConsoleFreeze : null;
      if (activeConsole) {
        return {
          state: 'stalled',
          reason: activeConsole.kind,
          conversationId: conversationId || '',
          stalledForMs: Math.max(0, nowMs - activeConsole.atMs),
          consoleMatch: activeConsole,
          activeToolName: ''
        };
      }

      const entry = conversationId ? conversations.get(conversationId) : null;
      if (!entry) {
        return {
          state: 'healthy',
          reason: 'idle',
          conversationId: conversationId || '',
          stalledForMs: 0,
          consoleMatch: null,
          activeToolName: ''
        };
      }

      const quietMs = Math.max(0, nowMs - entry.lastGrowthAtMs);
      const effectiveStallMs = resolveStallMs(stallMsOverride);

      if (entry.hasRunningSubagents || isAsyncWaitToolName(entry.activeToolName)) {
        entry.suspectSinceMs = null;
        return {
          state: 'waiting',
          reason: entry.hasRunningSubagents ? 'derived_subtree_running' : 'async_tool_wait',
          conversationId: entry.conversationId,
          stalledForMs: 0,
          consoleMatch: null,
          activeToolName: entry.activeToolName
        };
      }

      if (quietMs < effectiveStallMs) {
        entry.suspectSinceMs = null;
        return {
          state: 'healthy',
          reason: 'active',
          conversationId: entry.conversationId,
          stalledForMs: 0,
          consoleMatch: null,
          activeToolName: entry.activeToolName
        };
      }

      // Two-phase zero-growth recheck: require confirmGapMs past first suspect timestamp
      // (or exceeding generatingCeilingMs) before declaring stalled.
      if (entry.suspectSinceMs === null) {
        entry.suspectSinceMs = nowMs;
      }
      const suspectElapsed = nowMs - entry.suspectSinceMs;
      if (suspectElapsed >= confirmGapMs || quietMs >= Math.max(effectiveStallMs + confirmGapMs, generatingCeilingMs)) {
        return {
          state: 'stalled',
          reason: 'stream_zero_growth',
          conversationId: entry.conversationId,
          stalledForMs: quietMs,
          consoleMatch: null,
          activeToolName: entry.activeToolName
        };
      }

      return {
        state: 'waiting',
        reason: 'zero_growth_recheck',
        conversationId: entry.conversationId,
        stalledForMs: quietMs,
        consoleMatch: null,
        activeToolName: entry.activeToolName
      };
    },

    clearConversation(conversationId) {
      if (conversationId) conversations.delete(conversationId);
    },

    reset() {
      conversations.clear();
      lastConsoleFreeze = null;
    }
  };
}
