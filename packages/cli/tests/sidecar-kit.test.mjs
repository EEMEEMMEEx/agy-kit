import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { renderAuxPaneHtml, startSidecarWebUi } from '../../plugin/lib/sidecar-ui.mjs';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

test('renderAuxPaneHtml includes agy-kit Control Center with Gateway/Proxy status and zero emojis', () => {
  const html = renderAuxPaneHtml({ version: '1.3.0', language: 'en' });
  assert.ok(html.includes('id="agy-kit-panel"'));
  assert.ok(html.includes('id="kit-gateway-status"'));
  assert.ok(html.includes('id="kit-proxy-status"'));
  assert.ok(html.includes('id="kit-gateway-link"'));
  assert.ok(html.includes('/api/kit-status'));
  const panelSlice = html.slice(html.indexOf('id="agy-kit-panel"'), html.indexOf('</section>'));
  assert.doesNotMatch(panelSlice, /\p{Extended_Pictographic}/u);
});

test('startSidecarWebUi enforces auth on /api/kit-status and serves gateway/proxy status', async () => {
  const port = await getFreePort();
  const token = 'test-kit-token-123';
  const close = await startSidecarWebUi({
    port,
    token,
    version: '1.3.0',
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en' }),
    getKitStatus: async () => ({
      gateway: { online: true, port: 51000, url: 'http://127.0.0.1:51000' },
      proxy: { online: true, port: 50999, url: 'http://127.0.0.1:50999' },
      patchLockActive: false,
    }),
  });
  try {
    const base = `http://127.0.0.1:${port}`;

    const unauth = await fetch(`${base}/api/kit-status`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`${base}/api/kit-status`, {
      headers: { 'x-sidecar-token': token },
    });
    assert.equal(auth.status, 200);
    const body = await auth.json();
    assert.equal(body.gateway.online, true);
    assert.equal(body.proxy.online, true);
    assert.equal(body.patchLockActive, false);
  } finally {
    await close();
  }
});
