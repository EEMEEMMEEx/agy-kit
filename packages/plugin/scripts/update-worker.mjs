import { readFileSync } from 'node:fs';
import { awaitUpdateWorkerGrant, recoverUpdateJob, runUpdateJob } from '../lib/update-manager.mjs';

try {
  const planPath = process.argv[2];
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  if (process.argv[3] === '--recover') recoverUpdateJob(plan, planPath);
  else {
    if (process.platform === 'win32') await awaitUpdateWorkerGrant(plan, planPath);
    await runUpdateJob(plan);
  }
} catch (error) {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
}
