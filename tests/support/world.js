import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import yaml from "js-yaml";

import { FakeGitHub } from "./fake-github.js";
import { FakeJira } from "./fake-jira.js";

export const INBOX = "owner/inbox";
export const KRAKEN = "owner/kraken-tasks";

const root = fileURLToPath(new URL("../../", import.meta.url));
const readYaml = (path) => yaml.load(readFileSync(join(root, path), "utf8"));
const action = readYaml("action.yml");
const [gateStep] = readYaml("inbox/.github/workflows/mr-jones.yml").jobs.gate.steps;
const fakeCli = join(root, "tests/support/fake-cli.cjs");
const exitOnMessage = new URL("./exit-on-message.js", import.meta.url).href;

export function triageAnswer(changes = {}) {
  return {
    summary: "Fix the login flow",
    kind: "bug",
    goal: "Login works after a redirect.",
    acceptance: ["`npm test -- login` passes."],
    project: "product",
    actor: null,
    tier: "light",
    effort: "low",
    risk_notes: [],
    confidence: "high",
    ...changes,
  };
}

// Like GitHub, passes the gate only what the inbox workflow forwards.
function forwarded(settings) {
  const value = (expression) => settings[/(?:vars|secrets)\.(\w+)/.exec(expression)[1]] ?? "";
  return Object.fromEntries(Object.entries(gateStep.env).map(([name, expression]) => [name, value(expression)]));
}

/** Everything outside Mr Jones: Jira, GitHub, the triage CLI and the disk. */
export class World {
  directory = mkdtempSync(join(tmpdir(), "mr-jones-e2e-"));
  #bin = join(this.directory, "bin");
  #cliRecord = join(this.directory, "cli.json");
  cli = { stdout: JSON.stringify(triageAnswer()) };

  static async create(t) {
    const world = new World();
    world.jira = await new FakeJira().start();
    world.github = await new FakeGitHub().start();
    // Kraken's own labels: `other` is a project of the config, never of Kraken.
    world.github.defineLabel(KRAKEN, "kraken-task");
    world.github.defineLabel(KRAKEN, "project:product");
    t.after(() => world.#destroy());
    world.env = {
      MRJONES_ENABLED: "true",
      MRJONES_JIRA_EMAIL: "owner@example.test",
      MRJONES_JIRA_API_TOKEN: "jira-secret",
      MRJONES_GITHUB_TOKEN: "inbox-secret",
    };
    world.config = world.#defaultConfig();
    world.installCli("pi", "pi-launcher.js");
    return world;
  }

  get cards() {
    return this.github.issuesIn(INBOX);
  }

  get tasks() {
    return this.github.issuesIn(KRAKEN);
  }

  get cliCall() {
    return existsSync(this.#cliRecord) ? JSON.parse(readFileSync(this.#cliRecord, "utf8")) : undefined;
  }

  installCli(...names) {
    rmSync(this.#bin, { recursive: true, force: true });
    mkdirSync(this.#bin);
    for (const name of names) {
      copyFileSync(fakeCli, join(this.#bin, name));
      chmodSync(join(this.#bin, name), 0o755);
    }
  }

  /** Runs the intake service for one cycle, as `npm run once` does. */
  async poll() {
    const run = await this.#finish(this.#startService("--once"));
    return { ...run, report: run.events.at(-1) };
  }

  /** Runs the service as `npm start` does, until the condition holds. */
  async serveUntil(condition) {
    const service = this.#startService();
    const finished = this.#finish(service);
    while (!condition()) await new Promise((resolve) => setTimeout(resolve, 20));
    service.send("exit");
    return finished;
  }

  /** Adds a label to a card and runs the workflow GitHub would start. */
  async label(card, label, { by = "owner", vars = {} } = {}) {
    card.labels.push({ name: label });
    const event = join(this.directory, "event.json");
    writeFileSync(event, JSON.stringify({
      action: "labeled",
      label: { name: label },
      issue: { number: card.number },
      repository: { full_name: INBOX },
      sender: { login: by },
    }));
    return this.#finish(this.#run([join(root, action.runs.main)], {
      GITHUB_EVENT_PATH: event,
      ...forwarded({ ...this.#gateSettings(), ...vars }),
    }));
  }

  #gateSettings() {
    return {
      GITHUB_TOKEN: "actions-secret",
      MRJONES_ENABLED: "true",
      MRJONES_COORDINATION_REPO: KRAKEN,
      MRJONES_COORDINATION_TOKEN: "kraken-secret",
      MRJONES_APPROVERS: "owner, partner",
    };
  }

  #startService(...args) {
    if (this.env) {
      const lines = Object.entries(this.env).map(([name, value]) => `${name}=${value}`);
      writeFileSync(join(this.directory, ".env"), lines.join("\n"));
    }
    // JSON is valid YAML.
    writeFileSync(join(this.directory, "mr-jones.yml"), JSON.stringify(this.config));
    return this.#run(["--import", exitOnMessage, join(root, "src/service.js"), ...args], {
      FAKE_CLI: JSON.stringify({ ...this.cli, record: this.#cliRecord }),
    });
  }

  #run(args, env) {
    return spawn(process.execPath, args, {
      cwd: this.directory,
      env: { ...this.#cleanEnvironment(), GITHUB_API_URL: this.github.url, ...env },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
  }

  #cleanEnvironment() {
    const inherited = Object.entries(process.env).filter(([name]) => !/^(MRJONES_.*|GITHUB_.*|PATH)$/i.test(name));
    return { ...Object.fromEntries(inherited), PATH: [this.#bin, ...this.#nodeDirectory()].join(delimiter) };
  }

  // The fake pi is a script that needs node; an absent CLI must stay absent.
  #nodeDirectory() {
    return existsSync(join(this.#bin, "pi")) ? [dirname(process.execPath)] : [];
  }

  async #finish(child) {
    const output = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"]) child[stream].on("data", (chunk) => { output[stream] += chunk; });
    const [code] = await once(child, "close");
    const events = output.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { code, events, ...output };
  }

  #defaultConfig() {
    return {
      inbox_repo: INBOX,
      coordination_repo: KRAKEN,
      approvers: { users: ["owner"] },
      sources: {
        jira: {
          enabled: true,
          base_url: this.jira.url,
          interval_minutes: 0.001,
          lookback_minutes: 15,
          jql: "project = APP ORDER BY updated DESC",
        },
      },
      rules: [{ name: "bugs", when: { source: "jira", kind_hint: "bug" }, project: "product" }],
      projects: { product: { description: "The web app" }, other: { description: "Another system" } },
      tiers: ["light", "medium", "heavy"],
      efforts: ["low", "medium", "high"],
      llm: { runner: "pi", args: ["--model", "test-model"], timeout_seconds: 20 },
    };
  }

  #destroy() {
    this.jira.stop();
    this.github.stop();
    rmSync(this.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
