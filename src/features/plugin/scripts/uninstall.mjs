import { tmpdir } from 'node:os';
import { uninstallPlugin } from '../lib/lifecycle.mjs';

try {
  const args = process.argv.slice(2);
  const homeIndex = args.indexOf('--home');
  process.chdir(tmpdir());
  const result = await uninstallPlugin({
    home: homeIndex >= 0 ? args[homeIndex + 1] : undefined,
    purge: !args.includes('--keep-settings'),
  });
  if (args.includes('--json')) {
    console.log(JSON.stringify(result));
  } else {
    console.log(
      result.purged
        ? 'Uninstalled the plugin and removed plugin data. Native chat history was preserved.'
        : 'Uninstalled the plugin. Personal settings were preserved.',
    );
    if (result.retained.length) {
      console.log(`${result.retained.length} file(s) could not be confirmed as plugin-owned and were not deleted.`);
    }
  }
} catch (error) {
  console.error('Uninstallation failed: ' + error.message);
  process.exitCode = 1;
}
