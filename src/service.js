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

const SOURCES = { jira: JiraSource };

function enabledSources({ sources }) {
  const enabled = Object.keys(SOURCES).filter((name) => sources[name]?.enabled);
  if (enabled.length === 0) throw new Error("No source is enabled in mr-jones.yml");
  return enabled.map((name) => new SOURCES[name](sources[name], process.env));
}

function pipelineFor(config) {
  return new Pipeline({
    inbox: new Repository(config.inbox_repo, gitHubApi(process.env.MRJONES_GITHUB_TOKEN)),
    rules: config.rules,
    triage: new Triage(new TriageCli(config.llm), config),
  });
}

async function serve({ once }) {
  const config = await loadConfig(process.env.MRJONES_CONFIG ?? "mr-jones.yml");
  const sources = enabledSources(config);
  const cycle = new Cycle(sources, pipelineFor(config));
  const interval = Math.min(...sources.map(({ intervalMinutes }) => intervalMinutes)) * 60_000;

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
