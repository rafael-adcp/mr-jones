import { setTimeout as sleep } from "node:timers/promises";

import { loadConfig } from "./config.js";
import { Cycle } from "./cycle.js";
import { isOn } from "./environment.js";
import { Repository, gitHubApi } from "./github.js";
import { fail, log } from "./log.js";
import { Pipeline } from "./pipeline.js";
import { JiraSource } from "./sources/jira.js";
import { TriageCli } from "./triage-cli.js";
import { Triage } from "./triage.js";

// The schema admits only the types listed here.
const SOURCE_TYPES = { jira: JiraSource };

function sourcesFor({ sources }) {
  return sources.map((settings) => new SOURCE_TYPES[settings.type](settings, process.env));
}

function cycleFor(config) {
  const inbox = new Repository(config.inbox_repo, gitHubApi(process.env.MRJONES_GITHUB_TOKEN));
  return new Cycle({
    sources: sourcesFor(config),
    inbox,
    pipeline: new Pipeline({ inbox, triage: new Triage(new TriageCli(config.llm), config) }),
    polling: config.polling,
  });
}

async function serve({ once }) {
  const config = await loadConfig(process.env.MRJONES_CONFIG ?? "mr-jones.yml");
  const cycle = cycleFor(config);
  const interval = config.polling.interval_minutes * 60_000;

  const runAndReport = async () => log({ step: "cycle", ...(await cycle.run()) });

  await runAndReport();
  while (!once) {
    await sleep(interval);
    await runAndReport();
  }
}

try {
  process.loadEnvFile(process.env.MRJONES_ENV_FILE ?? ".env");
  if (isOn("MRJONES_ENABLED")) await serve({ once: process.argv.includes("--once") });
  else log({ step: "cycle", disabled: true });
} catch (error) {
  fail(error);
}
