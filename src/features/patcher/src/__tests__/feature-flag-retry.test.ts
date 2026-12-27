import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const preload = ts.transpileModule(readFileSync(resolve('src/customPreload.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const openWindows: JSDOM[] = [];
afterEach(() => {
  for (const dom of openWindows.splice(0)) dom.window.close();
});

function captureInjectedScript(): string {
  let captured = '';
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://127.0.0.1:41252/',
    runScripts: 'outside-only',
  });
  openWindows.push(dom);
  const context = dom.getInternalVMContext();
  Object.assign(context, {
    exports: {},
    require: (id: string) => {
      if (id !== 'electron') throw new Error(`Sandbox dependency: ${id}`);
      return {
        ipcRenderer: { invoke: vi.fn() },
        webFrame: {
          executeJavaScript: (code: string) => {
            captured = code;
            return Promise.resolve();
          },
        },
      };
    },
    Response,
    Request,
  });
  runInContext(preload, context);
  return captured;
}

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  listeners = new Map<string, ((event: { data?: string }) => void)[]>();
  sent: string[] = [];
  constructor(public url: string, public protocols?: string | string[]) {}
  addEventListener(type: string, listener: (event: { data?: string }) => void) {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, listener: (event: { data?: string }) => void) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((entry) => entry !== listener));
  }
  send(data: string) {
    this.sent.push(data);
  }
  emit(event: { data?: string }) {
    for (const listener of [...(this.listeners.get('message') || [])]) listener(event);
  }
}

const GET_MENDEL = '/exa.language_server_pb.LanguageServerService/GetMendelFlags';
const requiredFlags = ['enable-plugins', 'enable-sidebar-redesign', 'enable-sidecars'];

function setup() {
  const script = captureInjectedScript();
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://127.0.0.1:41252/',
    runScripts: 'outside-only',
  });
  openWindows.push(dom);
  const host = dom.window as unknown as { WebSocket: unknown; __agyKitMendelFlagRetry?: boolean };
  host.WebSocket = FakeWebSocket;
  dom.window.eval(script);
  return { script, host };
}

function experimentFlags(message: Record<string, unknown>): Record<string, boolean> {
  const payload = message.payload as { experimentConfig?: { experiments?: { keyString?: string; disabled?: boolean }[] } };
  const result: Record<string, boolean> = {};
  for (const entry of payload?.experimentConfig?.experiments || []) {
    if (entry.keyString) result[entry.keyString] = entry.disabled !== true;
  }
  return result;
}

describe('GetMendelFlags sidebar guard', () => {
  it('injects a page-world guard before page scripts run', () => {
    const { script, host } = setup();
    expect(script).toContain('GetMendelFlags');
    expect(script).toContain('__agyKitMendelFlagRetry');
    for (const flag of requiredFlags) expect(script).toContain(flag);
    expect(host.__agyKitMendelFlagRetry).toBe(true);
  });

  it('adds all sidebar flags to an empty GetMendelFlags snapshot without retrying', () => {
    const { host } = setup();
    void host;
    const dom = openWindows.at(-1)!;
    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));

    ws.send(JSON.stringify({ streamId: 'stream-1', type: 'start', procedure: GET_MENDEL, stream: false }));
    ws.emit({ data: JSON.stringify({ streamId: 'stream-1', type: 'data', payload: {} }) });
    ws.emit({ data: JSON.stringify({ streamId: 'stream-1', type: 'end', statusCode: 200 }) });

    expect(ws.sent).toHaveLength(1);
    expect(received.map((message) => message.type)).toEqual(['data', 'end']);
    expect(received[0].streamId).toBe('stream-1');
    const flags = experimentFlags(received[0]);
    for (const flag of requiredFlags) expect(flags[flag]).toBe(true);
  });

  it('synthesizes a data frame when the server ends an empty snapshot without data', () => {
    const { host } = setup();
    void host;
    const dom = openWindows.at(-1)!;
    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));

    ws.send(JSON.stringify({ streamId: 'stream-2', type: 'start', procedure: GET_MENDEL, stream: false }));
    ws.emit({ data: JSON.stringify({ streamId: 'stream-2', type: 'end', statusCode: 200 }) });

    expect(received.map((message) => message.type)).toEqual(['data', 'end']);
    const flags = experimentFlags(received[0]);
    for (const flag of requiredFlags) expect(flags[flag]).toBe(true);
  });

  it('keeps other experiments and forces disabled sidebar flags on', () => {
    const { host } = setup();
    void host;
    const dom = openWindows.at(-1)!;
    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));

    ws.send(JSON.stringify({ streamId: 'stream-3', type: 'start', procedure: GET_MENDEL, stream: false }));
    const payload = {
      experimentConfig: {
        experiments: [
          { keyString: 'enable-plugins', disabled: true },
          { keyString: 'unrelated-experiment', disabled: false },
        ],
      },
    };
    ws.emit({ data: JSON.stringify({ streamId: 'stream-3', type: 'data', payload }) });
    ws.emit({ data: JSON.stringify({ streamId: 'stream-3', type: 'end', statusCode: 200 }) });

    expect(ws.sent).toHaveLength(1);
    expect(received.map((message) => message.type)).toEqual(['data', 'end']);
    const flags = experimentFlags(received[0]);
    for (const flag of requiredFlags) expect(flags[flag]).toBe(true);
    expect(flags['unrelated-experiment']).toBe(true);
  });

  it('passes other RPC traffic through untouched', () => {
    const { host } = setup();
    void host;
    const dom = openWindows.at(-1)!;
    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));

    ws.send(JSON.stringify({ streamId: 'stream-4', type: 'start', procedure: '/other/Rpc', stream: false }));
    ws.emit({ data: JSON.stringify({ streamId: 'stream-4', type: 'data', payload: { value: 1 } }) });
    ws.emit({ data: JSON.stringify({ streamId: 'stream-4', type: 'end', statusCode: 200 }) });

    expect(ws.sent).toHaveLength(1);
    expect(received.map((message) => message.type)).toEqual(['data', 'end']);
    expect(received[0].payload).toEqual({ value: 1 });
  });
});
