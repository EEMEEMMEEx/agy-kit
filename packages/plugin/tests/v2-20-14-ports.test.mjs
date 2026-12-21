import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolveWindowsEnvVar } from '../lib/wsl.mjs';
import { SUPPORTED_LANGUAGES, getLocalePack } from '../lib/locales/index.mjs';
import { toZhTw } from '../lib/zh-tw.mjs';
import { normalizeSettings } from '../lib/settings.mjs';
import { resolveOpenCodeGoSessionId, completeText } from '../lib/ai-provider.mjs';

test('WSL2: resolveWindowsEnvVar uses cmd.exe /u with utf16le encoding for non-ASCII usernames (#781)', () => {
  const unicodeUserPath = 'C:\\Users\\ทดสอบ\\AppData\\Roaming';
  let seenArgs = null;
  let seenEncoding = null;
  const resolved = resolveWindowsEnvVar('APPDATA', {
    env: { PATH: '/usr/bin', WSL_DISTRO_NAME: 'Ubuntu' },
    runSpawn: (_cmd, args, opts) => {
      seenArgs = args;
      seenEncoding = opts?.encoding;
      return { status: 0, stdout: `${unicodeUserPath}\r\n` };
    }
  });
  assert.equal(resolved, unicodeUserPath);
  assert.ok(seenArgs?.includes('/u'));
  assert.equal(seenEncoding, 'utf16le');
});

test('i18n: Message from parent agent and From parent agent are translated across all locales (#784)', () => {
  const document = { nodeType: 9, createTreeWalker: () => ({ nextNode: () => null }), querySelectorAll: () => [] };
  const context = vm.createContext({
    document,
    NodeFilter: { SHOW_TEXT: 4 },
    __agyToZhTw: toZhTw,
    MutationObserver: class { observe() {} disconnect() {} }
  });
  vm.runInContext(readFileSync('lib/native-i18n.js', 'utf8'), context);
  const t = context.__agyI18n.t;
  assert.equal(t('Message from parent agent', 'zh-CN'), '来自父智能体的消息');
  assert.equal(t('Message from parent agent', 'zh-TW'), '來自父智能體的訊息');
  assert.equal(t('From parent agent', 'zh-CN'), '来自父智能体');
  assert.equal(t('From parent agent', 'zh-TW'), '來自父智能體');
  for (const language of SUPPORTED_LANGUAGES) {
    if (language === 'zh-CN' || language === 'zh-TW' || language === 'en') continue;
    const pack = getLocalePack(language);
    assert.ok(pack?.entries?.['Message from parent agent'], `missing Message from parent agent in ${language}`);
    assert.ok(pack?.entries?.['From parent agent'], `missing From parent agent in ${language}`);
  }
});

test('settings: contextLimit accepts 400K preset (#780)', () => {
  assert.equal(normalizeSettings({ contextLimit: 400000 }).contextLimit, 400000);
  assert.equal(normalizeSettings({ contextLimit: 123456 }).contextLimit, 0);
});

test('ai-provider: OpenCode Go requests attach isolated x-opencode-session routing header (#527, #783)', async () => {
  const sid = resolveOpenCodeGoSessionId('https://opencode.ai/zen/go/v1');
  assert.match(sid, /^ses_[a-f0-9]{32}$/);
  assert.equal(resolveOpenCodeGoSessionId('https://opencode.ai/zen/go/v1', sid), sid);
  assert.equal(resolveOpenCodeGoSessionId('https://api.openai.com/v1'), '');

  const seenHeaders = [];
  await completeText({
    protocol: 'openai',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    model: 'glm-5',
    prompt: 'hello',
    apiKey: 'sk-test',
    conversationId: 'rc~inst123~550e8400-e29b-41d4-a716-446655440000',
    fetcher: async (_url, init) => {
      seenHeaders.push(init.headers);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(seenHeaders.length, 1);
  assert.match(seenHeaders[0]['x-opencode-session'], /^ses_[a-f0-9]{32}$/);
  assert.equal(seenHeaders[0]['User-Agent'], 'agy-powertools');
});

test('remote-control: rc~ conversation IDs pass validator across core modules (#776)', () => {
  const rcId = 'rc~inst123~550e8400-e29b-41d4-a716-446655440000';
  const sidebarSrc = readFileSync('lib/native-sidebar-monitor.js', 'utf8');
  assert.match(sidebarSrc, /\[a-zA-Z0-9_~-\]/);
  const clientSrc = readFileSync('lib/native-client.js', 'utf8');
  assert.match(clientSrc, /extractConversationIdFromPath/);
  const uiSrc = readFileSync('lib/native-ui.js', 'utf8');
  assert.match(uiSrc, /const targetConv=extractConversationIdFromPath\(target\)\|\|'';/);
  assert.doesNotMatch(uiSrc, /target\.match\(\/\^\\\/c\\\/\(\[a-zA-Z0-9_-\]\+\)\/\)/);
  const parserSrc = readFileSync('lib/session-parser.mjs', 'utf8');
  assert.match(parserSrc, /\[a-zA-Z0-9_~-\]/);
  assert.ok(/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test(rcId));
  assert.equal(/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test('../escape'), false);
  assert.equal(/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test('rc~a/b'), false);
});
