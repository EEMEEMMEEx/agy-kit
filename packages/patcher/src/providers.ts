// >>> rust-anything: patcherproviders-rs is on. `rust-anything disable ../../../rust/patcherproviders-rs` removes this block.
const __rustAnything_patcherproviders_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_PATCHERPROVIDERS !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module') as { createRequire: (p: string) => NodeRequire }; const at = (p.getBuiltinModule('node:path') as { join: (...a: string[]) => string }).join(__dirname, '../../../rust/patcherproviders-rs/index.cjs'); return m.createRequire(at)(at); } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e; } })())(globalThis.process);
// @ts-expect-error rust-anything CJS/Vitest live binding reassignment
if (__rustAnything_patcherproviders_rs) { getProvider = __rustAnything_patcherproviders_rs.getProvider; isOpencodeProvider = __rustAnything_patcherproviders_rs.isOpencodeProvider; isOpencodeEndpoint = __rustAnything_patcherproviders_rs.isOpencodeEndpoint; describeOpencodeAccessError = __rustAnything_patcherproviders_rs.describeOpencodeAccessError; workersAiAccountPath = __rustAnything_patcherproviders_rs.workersAiAccountPath; resolveApiFormat = __rustAnything_patcherproviders_rs.resolveApiFormat; }
// <<< rust-anything: patcherproviders-rs
/** Shared provider presets derived from @agy-kit/shared/providers. */
export type ApiFormat = 'openai' | 'anthropic' | 'google';
export interface ProviderPreset {
  id: string;
  label: string;
  defaultUrl: string;
  apiFormat: ApiFormat;
  keyRequired: boolean;
}

interface SharedProvidersRuntime {
  PROVIDER_CATALOG?: readonly ProviderPreset[];
  formatUserAgent?: (component?: string) => string;
}

function loadSharedProviders(): SharedProvidersRuntime {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const shared = require('./shared') as SharedProvidersRuntime;
    if (Array.isArray(shared?.PROVIDER_CATALOG)) return shared;
  } catch {
    // Fallback when running tests directly from src/ without dist/shared.js adjacent.
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
  const providers = require('@agy-kit/shared/providers') as SharedProvidersRuntime;
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
  const version = require('@agy-kit/shared/version') as SharedProvidersRuntime;
  return {
    PROVIDER_CATALOG: providers.PROVIDER_CATALOG,
    formatUserAgent: version.formatUserAgent,
  };
}

const sharedRuntime = loadSharedProviders();

export const PROVIDERS: readonly ProviderPreset[] = (sharedRuntime.PROVIDER_CATALOG || []).map((p) => ({
  id: p.id,
  label: p.label,
  defaultUrl: p.defaultUrl,
  apiFormat: p.apiFormat,
  keyRequired: p.keyRequired,
}));

export function getProvider(id: string): ProviderPreset | undefined {
  return PROVIDERS.find((provider) => provider.id === id);
}

// OpenCode documents free chat requests without Authorization and asks external
// coding agents to identify themselves, rather than impersonating its own CLI.
export const OPENCODE_USER_AGENT =
  typeof sharedRuntime.formatUserAgent === 'function'
    ? sharedRuntime.formatUserAgent('antigravity-add-model')
    : 'antigravity-add-model/0.0.0';

export function isOpencodeProvider(provider?: string): boolean {
  return ['opencode', 'zen', 'opencode-go'].includes(provider || '');
}

/** Explicit providers may use a gateway; automatic detection requires the exact official origin. */
export function isOpencodeEndpoint(apiUrl: string, provider?: string): boolean {
  if (isOpencodeProvider(provider)) return true;
  try {
    const url = new URL(apiUrl);
    return url.origin === 'https://opencode.ai' && /^\/(?:inference|zen)(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

/** Classify access failures without exposing echoed credentials or provider response text. */
export function describeOpencodeAccessError(status: number, body = ''): string {
  if (status === 403 && /free tier can only be used from within opencode/i.test(body)) {
    return 'OpenCode restricts this free model to its own client (HTTP 403). Use the official OpenCode client or choose a model available to external clients through the OpenCode API.';
  }
  if (status === 401) {
    return 'OpenCode authentication rejected (HTTP 401). Add a valid OpenCode Console API key for paid models; keyless access is limited to the free chat models allowed by the service.';
  }
  return `OpenCode denied access (HTTP ${status}). Check the model, workspace permissions, and API key or Go subscription. Free pricing does not guarantee access from every client.`;
}

/** Explicit presets can use a proxy origin; only the official HTTPS origin is auto-detected. */
export function workersAiAccountPath(apiUrl: string, provider?: string): string | undefined {
  const url = new URL(apiUrl);
  if (
    provider !== 'workers-ai' &&
    !(url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\//.test(url.pathname))
  )
    return undefined;
  const match = url.pathname.match(/^(\/client\/v4\/accounts\/([^/]+)\/ai)\/v1(?:\/chat\/completions)?\/?$/);
  if (!match || !/^[a-f0-9]{32}$/i.test(match[2])) {
    throw new Error(
      'Set the Cloudflare API URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1/chat/completions using your 32-character Account ID.',
    );
  }
  return match[1];
}

/** Defaults for old files without apiFormat must not silently change protocol. */
export function resolveApiFormat(provider: string, override?: ApiFormat): ApiFormat {
  if (override) return override;
  if (['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp'].includes(provider)) return 'anthropic';
  return getProvider(provider)?.apiFormat || 'openai';
}
