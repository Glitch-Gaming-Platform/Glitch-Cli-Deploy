#!/usr/bin/env node

import { run } from '../src/cli.js';
import { CliError } from '../src/errors.js';

run(process.argv.slice(2)).catch((error) => {
  if (error instanceof CliError) {
    console.error(error.message);
    process.exitCode = error.exitCode;
    return;
  }

  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
