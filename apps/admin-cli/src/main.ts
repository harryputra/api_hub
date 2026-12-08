#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { runCli } from './cli.js';

process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  http: (input, init) => fetch(input, init),
  clock: { now: () => Date.now(), sleep: (ms) => delay(ms) },
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  readTextFile: (path) => readFile(path, 'utf8'),
});
