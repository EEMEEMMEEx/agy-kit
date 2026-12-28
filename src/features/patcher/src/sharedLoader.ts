/**
 * Runtime loader for the shared package.
 *
 * Standalone installs vendor a `./shared` bundle next to the compiled modules, while
 * workspace, test and Node-native-TypeScript runs resolve the `@agy-kit/shared/*`
 * subpath exports. Node's ESM loader has no `require`, so the CommonJS resolver is
 * rebuilt from the calling module URL before either path is tried.
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

type CreateRequire = (filename: string | URL) => NodeRequire;

const STACK_FILE_URL = /file:\/\/[^\s)]+/;
const SOURCE_POSITION = /:\d+:\d+$/;
const THIS_MODULE = /(?:^|[\\/])sharedLoader\.(?:ts|js)$/;

/** The `.ts`/`.js` file that called the loader, taken from the current stack. */
function callerFilename(): string | undefined {
  for (const line of (new Error().stack || '').split('\n')) {
    const match = line.match(STACK_FILE_URL);
    if (!match) continue;
    let filename: string;
    try {
      filename = fileURLToPath(match[0].replace(SOURCE_POSITION, ''));
    } catch {
      continue;
    }
    if (!THIS_MODULE.test(filename)) return filename;
  }
  return undefined;
}

/** `require` as-is under CommonJS, or a resolver anchored at the calling module under ESM. */
function resolveRequire(): NodeRequire {
  if (typeof require === 'function') return require;
  const { createRequire } = process.getBuiltinModule('node:module') as { createRequire: CreateRequire };
  return createRequire(callerFilename() || path.join(process.cwd(), 'src', 'features', 'patcher', 'package.json'));
}

/**
 * Resolve the shared runtime once: the vendored bundle when it provides everything the
 * caller needs, the workspace package otherwise.
 */
export function loadSharedRuntime<T>(
  isReady: (mod: Partial<T>) => boolean,
  loadFallback: (req: NodeRequire) => T,
): T {
  const req = resolveRequire();
  try {
    const shared = req('./shared') as Partial<T>;
    if (isReady(shared)) return shared as T;
  } catch {
    // No vendored bundle next to the compiled files: resolve the workspace package.
  }
  return loadFallback(req);
}
