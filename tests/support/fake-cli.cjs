#!/usr/bin/env node
// Stands in for pi. FAKE_CLI tells it how to behave.
const { writeFileSync } = require("node:fs");

const behavior = JSON.parse(process.env.FAKE_CLI);
writeFileSync(behavior.record, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  env: process.env,
}));
if (behavior.hang) setTimeout(() => {}, 60_000);
process.stdout.write(behavior.stdout ?? "");
process.exitCode = behavior.exitCode ?? 0;
