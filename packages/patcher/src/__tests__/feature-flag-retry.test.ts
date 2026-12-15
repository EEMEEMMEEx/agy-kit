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
  send(data: string) {
    this.sent.push(data);
  }
  emit(event: { data?: string }) {
    for (const listener of this.listeners.get('message') || []) listener(event);
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const GET_MENDEL = '/exa.language_server_pb.LanguageServerService/GetMendelFlags';

describe('GetMendelFlags startup retry', () => {
  it('injects a page-world WebSocket guard before page scripts run', () => {
    const script = captureInjectedScript();
    expect(script).toContain('GetMendelFlags');
    expect(script).toContain('__agyKitMendelFlagRetry');
  });

  it('retries an empty GetMendelFlags response and delivers only the populated snapshot', async () => {
    const script = captureInjectedScript();
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://127.0.0.1:41252/',
      runScripts: 'outside-only',
    });
    openWindows.push(dom);
    const host = dom.window as unknown as { WebSocket: unknown; __agyKitMendelFlagRetry?: boolean };
    host.WebSocket = FakeWebSocket;
    dom.window.eval(script);
    expect(host.__agyKitMendelFlagRetry).toBe(true);

    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));

    const start = {
      streamId: 'stream-1',
      type: 'start',
      procedure: GET_MENDEL,
      stream: false,
      headers: {},
      payload: {},
    };
    ws.send(JSON.stringify(start));
    expect(ws.sent).toHaveLength(1);

    // Language server has not loaded listExperiments yet: empty snapshot then end.
    ws.emit({ data: JSON.stringify({ streamId: 'stream-1', type: 'data', payload: {} }) });
    ws.emit({ data: JSON.stringify({ streamId: 'stream-1', type: 'end', statusCode: 200 }) });
    expect(received).toEqual([]);

    for (let attempt = 0; attempt < 20 && ws.sent.length < 2; attempt++) await sleep(50);
    expect(ws.sent).toHaveLength(2);
    const retry = JSON.parse(ws.sent[1]) as typeof start;
    expect(retry.type).toBe('start');
    expect(retry.procedure).toBe(GET_MENDEL);
    expect(retry.streamId).not.toBe('stream-1');

    const payload = {
      experimentConfig: {
        experiments: [
          { keyString: 'enable-plugins', disabled: false },
          { keyString: 'enable-sidebar-redesign', disabled: false },
        ],
      },
    };
    ws.emit({ data: JSON.stringify({ streamId: retry.streamId, type: 'data', payload }) });
    ws.emit({ data: JSON.stringify({ streamId: retry.streamId, type: 'end', statusCode: 200 }) });

    expect(received.map((message) => [message.type, message.streamId])).toEqual([
      ['data', 'stream-1'],
      ['end', 'stream-1'],
    ]);
    expect(received[0].payload).toEqual(payload);
  });

  it('passes a populated first response through without retrying', async () => {
    const script = captureInjectedScript();
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://127.0.0.1:41252/',
      runScripts: 'outside-only',
    });
    openWindows.push(dom);
    const host = dom.window as unknown as { WebSocket: unknown };
    host.WebSocket = FakeWebSocket;
    dom.window.eval(script);

    const ws = new (dom.window.WebSocket as unknown as new (url: string) => FakeWebSocket & { onmessage: ((event: { data?: string }) => void) | null })(`ws://127.0.0.1:41252/ws`);
    const received: Record<string, unknown>[] = [];
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)));
    ws.send(JSON.stringify({ streamId: 'stream-2', type: 'start', procedure: GET_MENDEL, stream: false }));

    const payload = { experimentConfig: { experiments: [{ keyString: 'enable-plugins', disabled: false }] } };
    ws.emit({ data: JSON.stringify({ streamId: 'stream-2', type: 'data', payload }) });
    ws.emit({ data: JSON.stringify({ streamId: 'stream-2', type: 'end', statusCode: 200 }) });
    await sleep(50);

    expect(ws.sent).toHaveLength(1);
    expect(received.map((message) => message.type)).toEqual(['data', 'end']);
    expect(received[0].streamId).toBe('stream-2');
  });
});
