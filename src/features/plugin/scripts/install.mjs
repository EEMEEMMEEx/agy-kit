import { accessSync, constants as fsConstants } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPlugin } from '../lib/lifecycle.mjs';
import { isWslEnvironment } from '../lib/wsl.mjs';

const hasStandardPosixNode = () =>
  ['/usr/local/bin/node', '/usr/bin/node', '/bin/node'].some((candidate) => {
    try {
      accessSync(candidate, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
const [major, minor] = process.versions.node.split('.').map(Number);

try {
  if (major < 22 || (major === 22 && minor < 13)) throw Error('Node.js 22.13 or newer is required');
  const args = process.argv.slice(2);
  const homeIndex = args.indexOf('--home');
  const result = await installPlugin({
    source: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
    home: homeIndex >= 0 ? args[homeIndex + 1] : undefined,
  });
  if (args.includes('--json')) {
    console.log(JSON.stringify(result));
  } else {
    if (!args.includes('--quiet')) {
      console.log(`Installed Agy Kit ${result.version}`);
      console.log('Reopen Antigravity to finish. The installer did not close it.');
    }
    if (result.sidecarNodeWarning) {
      console.log(`Warning: ${result.sidecarNodeWarning}`);
    }
    if (process.platform === 'darwin') {
      if (result.removedLegacyMacApps?.length) {
        console.log('Removed obsolete launcher Antigravity (Agy Kit).app.');
      }
      console.log(
        'macOS: open the official Antigravity app normally. If it cold-starts without a debug port, the plugin relaunches it once with the required flag. Disable automatic relaunch and switch to manual restart in Settings or the Agy Kit panel.',
      );
    }
    if (
      isWslEnvironment() &&
      !/^\/(?:usr\/local\/bin|usr\/bin|bin)\//.test(process.execPath) &&
      !hasStandardPosixNode()
    ) {
      console.log(
        `WSL2: Node.js is running from ${process.execPath}. Antigravity starts its WSL2 backend from a non-login shell; if the plugin does not load, run: sudo ln -sf "${process.execPath}" /usr/local/bin/node`,
      );
    }
  }
} catch (error) {
  console.error('Installation failed: ' + error.message);
  process.exitCode = 1;
}
