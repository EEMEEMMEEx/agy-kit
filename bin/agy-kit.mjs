#!/usr/bin/env node
import { runUnifiedCli } from '../src/cli/main.mjs';

const code = await runUnifiedCli(process.argv.slice(2));
process.exitCode = code;
